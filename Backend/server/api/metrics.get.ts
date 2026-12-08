import { defineEventHandler, getHeader, setHeader, setResponseStatus } from 'h3'
import { requireAdmin } from '../utils/security/auth'
import { adminQuery } from '../utils/core/db'
import { env } from '../utils/config/env'
import { apiError } from '../utils/core/http'
import { metricsSnapshot } from '../utils/core/metrics'
import { redis } from '../utils/core/redis'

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

export default defineEventHandler(async (event) => {
  const token = env('METRICS_TOKEN')
  if (token) {
    const header = getHeader(event, 'authorization') ?? ''
    const supplied = header.replace(/^Bearer\s+/i, '')
    if (supplied !== token) apiError('AUTH_REQUIRED', '指标令牌无效', 401)
  } else {
    await requireAdmin(event)
  }

  const [jobs, evals, crawlPending, ingestPending, crawlDlq, ingestDlq] = await Promise.all([
    adminQuery<{ status: string; count: string }>(
      `SELECT status, count(*)::text AS count FROM crawl_jobs GROUP BY status`
    ),
    adminQuery<{ status: string; count: string }>(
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

  setHeader(event, 'content-type', 'text/plain; version=0.0.4; charset=utf-8')
  setHeader(event, 'cache-control', 'no-store')
  setResponseStatus(event, 200)
  return `${lines.join('\n')}\n`
})
