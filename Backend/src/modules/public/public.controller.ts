import { HttpCode, Controller, Get, Post, Body, Req, Res, UseGuards } from '@nestjs/common'
import type { Request, Response } from 'express'
import { z } from 'zod'
import type { Kb } from '@kbqa/shared'
import { adminPool } from '../../../server/utils/core/db'
import { redis } from '../../../server/utils/core/redis'
import { metricsSnapshot } from '../../../server/utils/core/metrics'
import { env, intEnv } from '../../../server/utils/config/env'
import { apiError } from '../../../server/utils/core/http'
import { parseInput } from '../../../server/utils/core/validate'
import { listKbs } from '../../../server/utils/knowledge/kb'
import { embedQuery, rerank, searchKb, type SearchHit } from '../../../server/utils/knowledge/rag'
import { rateLimit } from '../../../server/utils/core/redis'
import { assertSameOrigin, type UserRow } from '../../../server/utils/security/auth'
import { SessionGuard, CurrentUser } from '../../common/auth'

interface KbHit extends SearchHit {
  kbId: string
  kbName: string
}

const searchSchema = z.object({
  query: z.string().min(1).max(2000),
  kbIds: z.array(z.string().uuid()).max(50).optional(),
  limit: z.number().int().min(1).max(30).default(10)
})

const READ_SCOPES = ['kb:read', 'kb:write', 'kb:admin', '*']

function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')
}

async function pending(stream: string, group: string): Promise<number> {
  try {
    const result = (await redis.xpending(stream, group)) as unknown
    return Array.isArray(result) ? Number(result[0] ?? 0) : 0
  } catch {
    return 0
  }
}

async function xlen(stream: string): Promise<number> {
  try {
    return await redis.xlen(stream)
  } catch {
    return 0
  }
}

@Controller()
export class PublicController {
  @Get('health')
  async health() {
    const [db, cache] = await Promise.allSettled([adminPool.query('select 1'), redis.ping()])
    return {
      ok: db.status === 'fulfilled' && cache.status === 'fulfilled',
      db: db.status === 'fulfilled',
      redis: cache.status === 'fulfilled',
      time: new Date().toISOString()
    }
  }

  @Get('models')
  @UseGuards(SessionGuard)
  models() {
    return {
      object: 'list',
      data: [{ id: 'kbqa', object: 'model', owned_by: 'kbqa' }]
    }
  }

  @Get('metrics')
  async metrics(@Req() req: Request, @Res() res: Response) {
    const token = env('METRICS_TOKEN')
    if (token) {
      const header = req.headers.authorization ?? ''
      const supplied = header.replace(/^Bearer\s+/i, '')
      if (supplied !== token) apiError('AUTH_REQUIRED', '指标令牌无效', 401)
    } else {
      const user = await (await import('../../../server/utils/security/auth')).requireAdmin(req)
      if (!user) apiError('FORBIDDEN', '需要管理员权限', 403)
    }

    const [jobs, evals, crawlPending, ingestPending, crawlDlq, ingestDlq] = await Promise.all([
      adminPool.query<{ status: string; count: string }>(
        `SELECT status, count(*)::text AS count FROM crawl_jobs GROUP BY status`
      ),
      adminPool.query<{ status: string; count: string }>(
        `SELECT status, count(*)::text AS count FROM eval_runs GROUP BY status`
      ),
      pending('kbqa:crawl:jobs', 'crawl-workers'),
      pending('kbqa:ingest:jobs', 'ingest-workers'),
      xlen('kbqa:crawl:dlq'),
      xlen('kbqa:ingest:dlq')
    ])

    const snapshot = metricsSnapshot()
    const lines: string[] = [
      '# HELP kbqa_up Process liveness.',
      '# TYPE kbqa_up gauge',
      'kbqa_up 1',
      '# HELP kbqa_uptime_seconds Process uptime.',
      '# TYPE kbqa_uptime_seconds gauge',
      `kbqa_uptime_seconds ${snapshot.uptimeSeconds}`,
      '# HELP kbqa_http_requests_total HTTP requests handled.',
      '# TYPE kbqa_http_requests_total counter',
      `kbqa_http_requests_total ${snapshot.requests}`,
      '# HELP kbqa_http_request_duration_seconds_total Accumulated request time.',
      '# TYPE kbqa_http_request_duration_seconds_total counter',
      `kbqa_http_request_duration_seconds_total ${(snapshot.durationMs / 1000).toFixed(3)}`
    ]
    for (const [status, count] of Object.entries(snapshot.byStatus)) {
      lines.push(`kbqa_http_requests_total{status="${escapeLabel(status)}"} ${count}`)
    }
    for (const row of jobs.rows) {
      lines.push(`kbqa_crawl_jobs{status="${escapeLabel(row.status)}"} ${Number(row.count)}`)
    }
    for (const row of evals.rows) {
      lines.push(`kbqa_eval_runs{status="${escapeLabel(row.status)}"} ${Number(row.count)}`)
    }
    lines.push(`kbqa_queue_pending{queue="crawl"} ${crawlPending}`)
    lines.push(`kbqa_queue_pending{queue="ingest"} ${ingestPending}`)
    lines.push(`kbqa_queue_dlq_length{queue="crawl"} ${crawlDlq}`)
    lines.push(`kbqa_queue_dlq_length{queue="ingest"} ${ingestDlq}`)

    res.type('text/plain; version=0.0.4; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.send(`${lines.join('\n')}\n`)
  }

  @Post('search')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  async search(
    @Req() req: Request,
    @Body() body: unknown,
    @CurrentUser() user: UserRow
  ) {
    assertSameOrigin(req)
    if (user.api_key_id) {
      const scopes: string[] = user.api_key_scopes ?? []
      if (!scopes.some((scope) => READ_SCOPES.includes(scope))) {
        apiError('FORBIDDEN', 'API Key 没有检索权限', 403)
      }
    }
    if (!(await rateLimit(`kbqa:rate:global-search:${user.id}`, 60, 60))) {
      apiError('RATE_LIMITED', '检索请求过于频繁', 429)
    }
    const input = parseInput(searchSchema, body)
    const limit = input.limit ?? 10
    const available: Kb[] = await listKbs(user)
    const wanted = input.kbIds ? new Set(input.kbIds) : null
    const kbs = wanted ? available.filter((kb) => wanted.has(kb.id)) : available
    if (!kbs.length) {
      return { query: input.query, elapsedMs: 0, candidates: 0, kbs: [], hits: [] }
    }

    const started = performance.now()
    const vector = await embedQuery(input.query)
    const perKb = await Promise.all(
      kbs.map(async (kb): Promise<KbHit[]> => {
        const hits = await searchKb(kb, input.query, vector)
        return hits.map((hit) => ({ ...hit, kbId: kb.id, kbName: kb.name }))
      })
    )
    const merged = perKb.flat().sort((a, b) => b.score - a.score)
    const seen = new Set<string>()
    const unique = merged.filter((hit) => {
      const key = `${hit.kbId}:${hit.chunkId}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    const rerankCandidates = Math.min(
      unique.length,
      Math.max(limit, intEnv('GLOBAL_RERANK_CANDIDATES', 40))
    )
    const ranked = await rerank(
      input.query,
      unique.slice(0, rerankCandidates),
      env('RERANK_ENABLED', 'true') !== 'false',
      limit
    )
    const byChunk = new Map(unique.map((hit) => [hit.chunkId, hit]))
    return {
      query: input.query,
      elapsedMs: Math.round(performance.now() - started),
      candidates: unique.length,
      kbs: kbs.map((kb) => ({ id: kb.id, name: kb.name })),
      hits: ranked.map((hit) => {
        const source = byChunk.get(hit.chunkId)
        return {
          ...hit,
          kbId: source?.kbId ?? '',
          kbName: source?.kbName ?? '',
          content: hit.content.slice(0, 1000)
        }
      })
    }
  }
}
