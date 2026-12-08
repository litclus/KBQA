import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { Redis } from 'ioredis'
import { documentAstSchema, type DocumentAst, type SectionAnalysis } from '@kbqa/shared'
import mammoth from 'mammoth'
import WordExtractor from 'word-extractor'
import { analyzeSection } from './ingest/analysis'
import { appPool, closeAppDb, withKb, type KbDbInfo } from './shared/appdb'
import { buildChunks, flattenSections } from './ingest/chunk'
import { closeDb, pool } from './shared/db'
import { embedTexts, vectorLiteral } from './ingest/embed'
import { ARTIFACTS_DIR, env, intEnv, REDIS_URL } from './shared/env'
import { sectionizeDoc, sectionizeDocx, sectionizeHtml, sectionizeText, sectionizeXlsx } from './ingest/sectionize'

interface IngestPage {
  id: string
  job_id: string
  kb_id: string
  url: string
  title: string | null
  status: string
  content_type: string | null
  html_path: string | null
  markdown_path: string | null
  file_path: string | null
  content_hash: string | null
  metadata: Record<string, unknown>
  schema_name: string
  role_name: string
  settings: { analysisEnabled?: boolean } | null
}

const ANALYSIS_ENABLED = env('ANALYSIS_ENABLED', 'true') !== 'false'
const ANALYSIS_MODEL = env('ANALYSIS_MODEL', env('COMPLETIONS_MODEL', ''))
const PROMPT_VERSION = env('ANALYSIS_PROMPT_VERSION', 'v1')

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor++
      if (index >= items.length) return
      results[index] = await fn(items[index]!, index)
    }
  })
  await Promise.all(workers)
  return results
}

async function loadPage(pageId: string): Promise<IngestPage> {
  const result = await pool.query<IngestPage>(
    `SELECT p.*, k.schema_name, k.role_name, k.settings
       FROM crawl_pages p
       JOIN kbs k ON k.id = p.kb_id
      WHERE p.id = $1`,
    [pageId]
  )
  const page = result.rows[0]
  if (!page) throw new Error(`crawl page ${pageId} not found`)
  return page
}

async function readArtifact(relative: string): Promise<Buffer> {
  const root = resolve(ARTIFACTS_DIR)
  const full = resolve(root, relative)
  if (!full.startsWith(root + sep)) throw new Error('artifact path escapes ARTIFACTS_DIR')
  return readFile(full)
}

async function parsePdf(buffer: Buffer, filename: string): Promise<DocumentAst> {
  const base = env('PARSER_URL', 'http://parser:8001').replace(/\/$/, '')
  const form = new FormData()
  form.append('file', new Blob([buffer as unknown as BlobPart], { type: 'application/pdf' }), filename)
  const response = await fetch(`${base}/parse/pdf`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(180_000)
  })
  if (!response.ok) throw new Error(`pdf parser returned ${response.status}: ${await response.text()}`)
  return documentAstSchema.parse(await response.json())
}

async function buildAst(page: IngestPage): Promise<DocumentAst> {
  const title = page.title || page.url
  if (page.html_path) {
    const html = await readArtifact(page.html_path)
    return sectionizeHtml(html.toString('utf8'), page.url)
  }

  if (!page.file_path) {
    if (page.markdown_path) {
      return sectionizeText((await readArtifact(page.markdown_path)).toString('utf8'), title, 'markdown', page.url)
    }
    throw new Error('crawl page has neither html_path nor file_path')
  }

  const buffer = await readArtifact(page.file_path)
  const extension = extname(page.file_path).toLowerCase()
  switch (extension) {
    case '.pdf':
      return parsePdf(buffer, page.file_path.split('/').pop() || 'document.pdf')
    case '.docx':
      return sectionizeDocx(buffer, title, page.url)
    case '.doc':
      return sectionizeDoc(buffer, title, page.url)
    case '.xlsx':
    case '.xls':
      return sectionizeXlsx(buffer, title, page.url)
    case '.html':
    case '.htm':
      return sectionizeHtml(buffer.toString('utf8'), page.url)
    case '.md':
    case '.markdown':
      return sectionizeText(buffer.toString('utf8'), title, 'markdown', page.url)
    case '.txt':
    case '.csv':
      return sectionizeText(buffer.toString('utf8'), title, 'text', page.url)
    default:
      throw new Error(`unsupported document type: ${extension}`)
  }
}

async function processPage(page: IngestPage): Promise<void> {
  if (page.status === 'ingested') return

  const ast = await buildAst(page)
  if (ast.status === 'unsupported_scanned') {
    await pool.query(
      `UPDATE crawl_pages SET status = 'unsupported_scanned', metadata = metadata || $2::jsonb WHERE id = $1`,
      [page.id, JSON.stringify({ reason: 'scanned PDF has no text layer; OCR is disabled' })]
    )
    return
  }
  if (ast.status === 'empty' || !ast.sections.length) {
    await pool.query(`UPDATE crawl_pages SET status = 'empty' WHERE id = $1`, [page.id])
    return
  }

  const sections = flattenSections(ast)
  if (!sections.length) {
    await pool.query(`UPDATE crawl_pages SET status = 'empty' WHERE id = $1`, [page.id])
    return
  }

  const analysisEnabled = page.settings?.analysisEnabled ?? ANALYSIS_ENABLED
  const analyses = await mapLimit(sections, intEnv('ANALYSIS_CONCURRENCY', 2), async (item) => {
    if (!analysisEnabled) {
      return {
        summary: '',
        keywords: [],
        entities: [],
        questions: [],
        sectionType: 'other',
        answerable: true,
        verified: false,
        unsupportedClaims: []
      } satisfies SectionAnalysis
    }
    return analyzeSection(ast.title, item.section.path, item.content)
  })

  const chunks = buildChunks(sections, {
    maxSectionChars: intEnv('MAX_SECTION_CHARS', 2400),
    minSectionChars: 120,
    overlapBlocks: 1,
    keepTablesWhole: true,
    maxTableChars: 6000,
    keepCodeWhole: true,
    maxCodeChars: 6000,
    skipSectionTypes: ['toc', 'nav', 'references']
  })

  const embeddingTexts = chunks.map((chunk) => {
    const item = sections[chunk.sectionIndex]!
    return `${item.section.path}\n${item.section.heading}\n${chunk.content}`
  })
  const vectors = await embedTexts(embeddingTexts)

  const kb: KbDbInfo = {
    id: page.kb_id,
    schema_name: page.schema_name,
    role_name: page.role_name
  }

  const documentId = await withKb(kb, async (client) => {
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM documents
        WHERE ($1::text IS NOT NULL AND source_url = $1)
           OR ($2::text IS NOT NULL AND file_path = $2)
        LIMIT 1`,
      [page.url || null, page.file_path]
    )

    let id = existing.rows[0]?.id
    const contentHash = page.content_hash || sha256(ast.sections.map((item) => JSON.stringify(item)).join(''))
    if (id) {
      await client.query(
        `UPDATE documents
            SET title=$2, source_url=$3, file_path=$4, source_type=$5, content_hash=$6,
                version=version+1, status='active', metadata=$7::jsonb, updated_at=now()
          WHERE id=$1`,
        [
          id,
          ast.title || page.title || page.url,
          page.url,
          page.file_path,
          ast.sourceType,
          contentHash,
          JSON.stringify({ ...page.metadata, jobId: page.job_id, ingestedAt: new Date().toISOString() })
        ]
      )
      await client.query(`DELETE FROM sections WHERE document_id = $1`, [id])
    } else {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO documents (source_type, source_url, file_path, title, lang, content_hash, metadata)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING id`,
        [
          ast.sourceType,
          page.url,
          page.file_path,
          ast.title || page.title || page.url,
          null,
          contentHash,
          JSON.stringify({ ...page.metadata, jobId: page.job_id, ingestedAt: new Date().toISOString() })
        ]
      )
      id = inserted.rows[0]!.id
    }

    const sectionIds: string[] = []
    for (const item of sections) {
      const analysis = analyses[item.index]!
      const sectionHash = sha256(item.content)
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO sections
          (document_id, parent_id, level, heading, path, ord, page_from, page_to, content_md,
           token_count, summary, keywords, entities, questions, section_type, quality,
           section_hash, analysis_status, analysis_model, prompt_version, metadata)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,1,$16,$17,$18,$19,$20::jsonb)
         RETURNING id`,
        [
          id,
          item.parentIndex === null ? null : sectionIds[item.parentIndex] ?? null,
          item.section.level,
          item.section.heading,
          item.section.path,
          item.index,
          item.section.pageFrom ?? null,
          item.section.pageTo ?? null,
          item.content,
          Math.ceil(item.content.length / 1.7),
          analysis.summary,
          analysis.keywords,
          analysis.entities,
          analysis.questions,
          analysis.sectionType,
          sectionHash,
          analysisEnabled ? 'done' : 'disabled',
          ANALYSIS_MODEL || null,
          PROMPT_VERSION,
          JSON.stringify({ answerable: analysis.answerable, verified: analysis.verified })
        ]
      )
      sectionIds[item.index] = inserted.rows[0]!.id
    }

    for (const [index, chunk] of chunks.entries()) {
      const item = sections[chunk.sectionIndex]!
      const analysis = analyses[chunk.sectionIndex]!
      const searchText = `${item.section.path}\n${item.section.heading}\n${analysis.keywords.join(' ')}\n${chunk.content}`
      await client.query(
        `INSERT INTO chunks
          (document_id, section_id, chunk_index, content, search_text, token_count,
           page_from, page_to, content_hash, embedding, metadata)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::vector,$11::jsonb)`,
        [
          id,
          sectionIds[chunk.sectionIndex],
          index,
          chunk.content,
          searchText,
          chunk.tokenCount,
          chunk.pageFrom ?? null,
          chunk.pageTo ?? null,
          sha256(chunk.content),
          vectorLiteral(vectors[index]!),
          JSON.stringify({ heading: item.section.heading, path: item.section.path })
        ]
      )
    }

    return id
  })

  await pool.query(
    `UPDATE crawl_pages
        SET status = 'ingested',
            metadata = metadata || $2::jsonb
      WHERE id = $1`,
    [page.id, JSON.stringify({ documentId, sections: sections.length, chunks: chunks.length })]
  )

  await redis.incr(`kbqa:kb-version:${page.kb_id}`)
  console.log(`[ingest] ${page.id} -> document ${documentId} (${sections.length} sections, ${chunks.length} chunks)`)
}

const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null })
const consumer = `ingest-worker-${process.pid}`
let stopping = false

async function ensureGroup(): Promise<void> {
  try {
    await redis.xgroup('CREATE', 'kbqa:ingest:jobs', 'ingest-workers', '0', 'MKSTREAM')
    console.log('[ingest] created consumer group ingest-workers')
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('BUSYGROUP')) throw error
  }
}

async function loop(): Promise<void> {
  await ensureGroup()
  console.log(`[ingest] consuming kbqa:ingest:jobs as ${consumer}`)

  while (!stopping) {
    const response = (await redis.xreadgroup(
      'GROUP',
      'ingest-workers',
      consumer,
      'COUNT',
      1,
      'BLOCK',
      5000,
      'STREAMS',
      'kbqa:ingest:jobs',
      '>'
    )) as unknown as Array<[string, Array<[string, string[]]>]> | null

    if (!response) continue

    for (const [, messages] of response) {
      for (const [id, fields] of messages) {
        const raw = fields[1]
        let pageId: string | undefined
        try {
          const payload = JSON.parse(raw || '{}') as { pageId?: string }
          pageId = payload.pageId
          if (!pageId) throw new Error('ingest payload has no pageId')
          const page = await loadPage(pageId)
          await processPage(page)
        } catch (error) {
          console.error(`[ingest] page ${pageId ?? id} failed`, error)
          if (pageId) {
            await pool
              .query(
                `UPDATE crawl_pages SET status = 'failed', metadata = metadata || $2::jsonb WHERE id = $1`,
                [pageId, JSON.stringify({ ingestError: error instanceof Error ? error.message : String(error) })]
              )
              .catch(() => undefined)
          }
          await redis
            .xadd(
              'kbqa:ingest:dlq',
              'MAXLEN',
              '~',
              '1000',
              '*',
              'data',
              JSON.stringify({ pageId, error: String(error) })
            )
            .catch(() => undefined)
        } finally {
          await redis.xack('kbqa:ingest:jobs', 'ingest-workers', id)
        }
      }
    }
  }
}

async function shutdown(): Promise<void> {
  stopping = true
  await redis.quit().catch(() => undefined)
  await closeDb().catch(() => undefined)
  await closeAppDb().catch(() => undefined)
}

process.on('SIGINT', () => void shutdown().then(() => process.exit(0)))
process.on('SIGTERM', () => void shutdown().then(() => process.exit(0)))

loop().catch(async (error) => {
  console.error('[ingest] fatal', error)
  await shutdown()
  process.exit(1)
})
