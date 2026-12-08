import { config } from 'dotenv'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Redis } from 'ioredis'
import type { Kb } from '@kbqa/shared'
import type { EvalRunSettings } from '@kbqa/shared'
import { closeDb, adminPool } from '../../server/utils/core/db'
import { env } from '../../server/utils/config/env'
import { embedQuery, rerank, searchKb } from '../../server/utils/knowledge/rag'

const here = dirname(fileURLToPath(import.meta.url))
config({ path: resolve(here, '../../.env') })

const redis = new Redis(env('REDIS_URL', 'redis://localhost:6379'), {
  maxRetriesPerRequest: null
})
const consumer = `eval-worker-${process.pid}`
let stopping = false

interface RunRow {
  id: string
  kb_id: string
  k: number
  total: number
  settings: EvalRunSettings
}

async function ensureGroup() {
  try {
    await redis.xgroup('CREATE', 'kbqa:eval:jobs', 'eval-workers', '0', 'MKSTREAM')
    console.log('[eval] created consumer group eval-workers')
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('BUSYGROUP')) throw error
  }
}

async function waitForSchema() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const result = await adminPool.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_name = 'eval_runs' AND column_name = 'status'`
    )
    if (result.rowCount) return
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  throw new Error('eval schema not ready')
}

async function loadKb(kbId: string): Promise<Kb> {
  const result = await adminPool.query(
    `SELECT * FROM kbs WHERE id = $1 AND status = 'active'`,
    [kbId]
  )
  const row = result.rows[0]
  if (!row) throw new Error('knowledge base not found')
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    schemaName: row.schema_name,
    roleName: row.role_name,
    status: row.status,
    settings: row.settings ?? {},
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString()
  }
}

async function run(runId: string, kbId: string, k: number) {
  const kb = await loadKb(kbId)
  const runResult = await adminPool.query<RunRow>(
    `SELECT id, kb_id, k, total, settings FROM eval_runs WHERE id = $1 AND kb_id = $2`,
    [runId, kbId]
  )
  const runRow = runResult.rows[0]
  if (!runRow) throw new Error('eval run not found')
  const effective = {
    ...kb,
    settings: { ...kb.settings, ...(runRow.settings ?? {}) }
  }
  const salt = JSON.stringify(runRow.settings ?? {})

  const cases = await adminPool.query<{
    id: string
    question: string
    expected_url: string | null
    expected_title: string | null
  }>(
    `SELECT id, question, expected_url, expected_title
       FROM eval_cases WHERE kb_id = $1
       ORDER BY created_at ASC LIMIT 50`,
    [kbId]
  )

  await adminPool.query(`UPDATE eval_runs SET status='running', progress=0 WHERE id=$1`, [runId])
  const detail: Array<Record<string, unknown>> = []
  const totalCases = cases.rows.length
  let hits = 0

  for (const [index, item] of cases.rows.entries()) {
    const vector = await embedQuery(item.question)
    const candidates = await searchKb(effective, item.question, vector, salt)
    const ranked = await rerank(
      item.question,
      candidates,
      effective.settings?.rerankEnabled,
      Math.max(k, 10)
    )
    const top = ranked.slice(0, k)
    const matched = top.find(
      (hit) =>
        (item.expected_url && hit.url === item.expected_url) ||
        (item.expected_title && hit.title.includes(item.expected_title))
    )
    if (matched) hits += 1
    detail.push({
      caseId: item.id,
      question: item.question,
      expectedUrl: item.expected_url,
      expectedTitle: item.expected_title,
      hit: Boolean(matched),
      actual: top.map((hit) => ({ title: hit.title, url: hit.url, score: hit.score }))
    })
    await adminPool.query(
      `UPDATE eval_runs SET progress=$2, hit_at_k=$3, detail=$4::jsonb WHERE id=$1`,
      [runId, index + 1, hits, JSON.stringify(detail)]
    )
  }

  await adminPool.query(
    `UPDATE eval_runs SET status='done', progress=$2, total=$2, hit_at_k=$3, detail=$4::jsonb, error=NULL WHERE id=$1`,
    [runId, totalCases, hits, JSON.stringify(detail)]
  )
  console.log(`[eval] ${runId} done: ${hits}/${totalCases}`)
}

async function loop() {
  await waitForSchema()
  await ensureGroup()
  console.log(`[eval] consuming kbqa:eval:jobs as ${consumer}`)
  while (!stopping) {
    const response = (await redis.xreadgroup(
      'GROUP',
      'eval-workers',
      consumer,
      'COUNT',
      1,
      'BLOCK',
      5000,
      'STREAMS',
      'kbqa:eval:jobs',
      '>'
    )) as unknown as Array<[string, Array<[string, string[]]>]> | null
    if (!response) continue
    for (const [, messages] of response) {
      for (const [id, fields] of messages) {
        const raw = fields[1] || '{}'
        let payload: { runId?: string; kbId?: string; k?: number } = {}
        try {
          payload = JSON.parse(raw) as typeof payload
          if (!payload.runId || !payload.kbId) throw new Error('invalid eval job payload')
          await run(payload.runId, payload.kbId, payload.k ?? 5)
        } catch (error) {
          console.error('[eval] job failed', error)
          if (payload.runId) {
            await adminPool
              .query(`UPDATE eval_runs SET status='failed', error=$2 WHERE id=$1`, [
                payload.runId,
                error instanceof Error ? error.message : String(error)
              ])
              .catch(() => undefined)
          }
          await redis
            .xadd(
              'kbqa:eval:dlq',
              'MAXLEN',
              '~',
              '500',
              '*',
              'data',
              JSON.stringify({ ...payload, error: String(error) })
            )
            .catch(() => undefined)
        } finally {
          await redis.xack('kbqa:eval:jobs', 'eval-workers', id)
        }
      }
    }
  }
}

async function shutdown() {
  stopping = true
  await redis.quit().catch(() => undefined)
  await closeDb().catch(() => undefined)
}

process.on('SIGINT', () => void shutdown().then(() => process.exit(0)))
process.on('SIGTERM', () => void shutdown().then(() => process.exit(0)))

loop().catch(async (error) => {
  console.error('[eval] fatal', error)
  await shutdown()
  process.exit(1)
})
