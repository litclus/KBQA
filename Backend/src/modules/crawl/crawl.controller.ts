import { createReadStream } from 'node:fs'
import { HttpCode, Body, Controller, Get, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common'
import type { Request, Response } from 'express'
import { crawlInputSchema } from '@kbqa/shared'
import { adminQuery, withKb } from '../../../server/utils/core/db'
import { apiError } from '../../../server/utils/core/http'
import { parseInput } from '../../../server/utils/core/validate'
import { audit } from '../../../server/utils/ops/audit'
import {
  artifactPath,
  cancelJob,
  contentTypeFor,
  createJob,
  getJob,
  issueWsTicket,
  mapJob,
  requireJobAccess,
  sendJobInput
} from '../../../server/utils/knowledge/crawl'
import { getKbForUser, kbContext, requireKbRole } from '../../../server/utils/knowledge/kb'
import { assertSameOrigin, clientIp, type UserRow } from '../../../server/utils/security/auth'
import { SessionGuard, CurrentUser } from '../../common/auth'

interface ComparePageRow {
  url: string
  title: string | null
  status: string
  content_hash: string | null
  metadata: Record<string, unknown>
}

function pageMap(rows: ComparePageRow[]) {
  return new Map(rows.map((row) => [row.url, row]))
}

interface DetailPageRow {
  id: string
  url: string
  final_url: string | null
  title: string | null
  status: string
  content_hash: string | null
  metadata: Record<string, unknown>
  created_at: Date
}

interface DocumentRow {
  id: string
  title: string
  source_url: string | null
  status: string
  version: number
  updated_at: Date
  sections: number
  chunks: number
}

@Controller('crawl')
export class CrawlController {
  @Get('artifacts/*path')
  @UseGuards(SessionGuard)
  async artifact(
    @CurrentUser() user: UserRow,
    @Param('path') path: string | string[],
    @Res() res: Response
  ): Promise<void> {
    const raw = Array.isArray(path) ? path.join('/') : path
    const [jobId] = raw.split('/')
    if (!jobId) {
      res.status(404).send('not found')
      return
    }
    await requireJobAccess(user, jobId)
    const filePath = artifactPath(raw)
    if (!filePath) {
      res.status(404).send('not found')
      return
    }
    res.setHeader('content-type', contentTypeFor(filePath))
    res.setHeader('cache-control', 'private, max-age=60')
    createReadStream(filePath).pipe(res)
  }

  @Get('jobs/:id')
  @UseGuards(SessionGuard)
  async job(@CurrentUser() user: UserRow, @Param('id') id: string) {
    return { job: mapJob(await requireJobAccess(user, id)) }
  }

  @Post('jobs/:id/cancel')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  async cancel(@Req() req: Request, @CurrentUser() user: UserRow, @Param('id') id: string) {
    assertSameOrigin(req)
    const job = await requireJobAccess(user, id)
    await cancelJob(id)
    await audit({
      userId: user.id,
      kbId: job.kb_id,
      action: 'crawl.cancel',
      detail: { jobId: id },
      ip: clientIp(req)
    })
    return { ok: true }
  }

  @Get('jobs/:id/compare')
  @UseGuards(SessionGuard)
  async compare(
    @CurrentUser() user: UserRow,
    @Param('id') baseId: string,
    @Query() query: Record<string, unknown>
  ) {
    const targetId = typeof query.with === 'string' ? query.with : ''
    if (!targetId) apiError('VALIDATION_FAILED', '需要 with 参数指定对比任务', 400)
    if (targetId === baseId) apiError('VALIDATION_FAILED', '不能和自身对比', 400)

    const [baseJob, targetJob] = await Promise.all([
      requireJobAccess(user, baseId),
      requireJobAccess(user, targetId)
    ])
    if (baseJob.kb_id !== targetJob.kb_id) {
      apiError('VALIDATION_FAILED', '只能对比同一知识库下的任务', 400)
    }

    const [basePages, targetPages] = await Promise.all([
      adminQuery<ComparePageRow>(
        `SELECT url, title, status, content_hash, metadata FROM crawl_pages WHERE job_id = $1`,
        [baseId]
      ),
      adminQuery<ComparePageRow>(
        `SELECT url, title, status, content_hash, metadata FROM crawl_pages WHERE job_id = $1`,
        [targetId]
      )
    ])
    const baseMap = pageMap(basePages.rows)
    const targetMap = pageMap(targetPages.rows)
    const urls = [...new Set([...baseMap.keys(), ...targetMap.keys()])].sort()

    let added = 0
    let removed = 0
    let changed = 0
    let unchanged = 0
    const rows = urls.map((url) => {
      const base = baseMap.get(url)
      const target = targetMap.get(url)
      let change: 'added' | 'removed' | 'changed' | 'same'
      if (!base) {
        added += 1
        change = 'added'
      } else if (!target) {
        removed += 1
        change = 'removed'
      } else if (base.content_hash !== target.content_hash) {
        changed += 1
        change = 'changed'
      } else {
        unchanged += 1
        change = 'same'
      }
      return {
        url,
        baseTitle: base?.title ?? null,
        targetTitle: target?.title ?? null,
        baseStatus: base?.status ?? null,
        targetStatus: target?.status ?? null,
        baseDocumentId: (base?.metadata?.documentId as string | undefined) ?? null,
        targetDocumentId: (target?.metadata?.documentId as string | undefined) ?? null,
        change
      }
    })

    const ingested = (rows: ComparePageRow[]) => rows.filter((row) => row.status === 'ingested').length

    return {
      comparison: {
        base: {
          id: baseJob.id,
          status: baseJob.status,
          createdAt: baseJob.created_at.toISOString(),
          pages: basePages.rows.length,
          ingested: ingested(basePages.rows)
        },
        target: {
          id: targetJob.id,
          status: targetJob.status,
          createdAt: targetJob.created_at.toISOString(),
          pages: targetPages.rows.length,
          ingested: ingested(targetPages.rows)
        },
        added,
        removed,
        changed,
        unchanged,
        rows: rows.slice(0, 1000)
      }
    }
  }

  @Get('jobs/:id/detail')
  @UseGuards(SessionGuard)
  async detail(@CurrentUser() user: UserRow, @Param('id') id: string) {
    const job = await requireJobAccess(user, id)
    const kb = await getKbForUser(user, job.kb_id)

    const pages = await adminQuery<DetailPageRow>(
      `SELECT id, url, final_url, title, status, content_hash, metadata, created_at
         FROM crawl_pages WHERE job_id = $1 ORDER BY url`,
      [job.id]
    )
    const documents = await withKb(kbContext(kb), (client) =>
      client.query<DocumentRow>(
        `SELECT d.id, d.title, d.source_url, d.status, d.version, d.updated_at,
                (SELECT count(*)::int FROM sections s WHERE s.document_id = d.id) AS sections,
                (SELECT count(*)::int FROM chunks c WHERE c.document_id = d.id) AS chunks
           FROM documents d
          WHERE d.metadata->>'jobId' = $1
          ORDER BY d.updated_at DESC`,
        [job.id]
      )
    )

    const byStatus: Record<string, number> = {}
    for (const page of pages.rows) {
      byStatus[page.status] = (byStatus[page.status] ?? 0) + 1
    }
    const documentRows = documents.rows.map((row) => ({
      id: row.id,
      title: row.title,
      url: row.source_url,
      status: row.status,
      version: row.version,
      sections: row.sections,
      chunks: row.chunks,
      updatedAt: row.updated_at.toISOString()
    }))

    return {
      job: {
        id: job.id,
        status: job.status,
        targetId: job.target_id,
        stats: job.stats,
        error: job.error,
        createdAt: job.created_at.toISOString(),
        startedAt: job.started_at?.toISOString() ?? null,
        finishedAt: job.finished_at?.toISOString() ?? null
      },
      summary: {
        pages: pages.rows.length,
        byStatus,
        documents: documentRows.length,
        sections: documentRows.reduce((total, row) => total + row.sections, 0),
        chunks: documentRows.reduce((total, row) => total + row.chunks, 0)
      },
      pages: pages.rows.map((page) => ({
        id: page.id,
        url: page.url,
        finalUrl: page.final_url,
        title: page.title,
        status: page.status,
        contentHash: page.content_hash,
        documentId: (page.metadata?.documentId as string | undefined) ?? null,
        sections: Number(page.metadata?.sections ?? 0),
        chunks: Number(page.metadata?.chunks ?? 0),
        ingestError: (page.metadata?.ingestError as string | undefined) ?? null,
        createdAt: page.created_at.toISOString()
      })),
      documents: documentRows
    }
  }

  @Post('jobs/:id/input')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  async input(
    @Req() req: Request,
    @CurrentUser() user: UserRow,
    @Param('id') id: string,
    @Body() body: unknown
  ) {
    assertSameOrigin(req)
    await requireJobAccess(user, id)
    const input = parseInput(crawlInputSchema, body)
    await sendJobInput(id, input)
    return { ok: true }
  }

  @Post('jobs/:id/replay')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  async replay(@Req() req: Request, @CurrentUser() user: UserRow, @Param('id') id: string) {
    assertSameOrigin(req)
    const job = await getJob(id)
    const kb = await requireKbRole(user, job.kb_id, ['owner', 'editor'])
    if (!job.target_id) apiError('CONFLICT', '该任务没有可重放的爬取目标', 409)

    const active = await adminQuery(
      `SELECT 1 FROM crawl_jobs
        WHERE target_id = $1 AND status IN ('queued','running','waiting_input')
        LIMIT 1`,
      [job.target_id]
    )
    if (active.rowCount) apiError('CONFLICT', '该目标还有进行中的任务', 409)

    const replayed = await createJob(kb, user, job.target_id)
    await audit({
      userId: user.id,
      kbId: kb.id,
      action: 'crawl.replay',
      detail: { sourceJobId: id, jobId: replayed.id, targetId: job.target_id },
      ip: clientIp(req)
    })
    return { job: replayed }
  }

  @Post('jobs/:id/ws-ticket')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  async wsTicket(@Req() req: Request, @CurrentUser() user: UserRow, @Param('id') id: string) {
    assertSameOrigin(req)
    const job = await requireJobAccess(user, id)
    return { ticket: await issueWsTicket(job), expiresIn: 120 }
  }
}
