import { defineEventHandler } from 'h3'
import { requireAdmin } from '../../utils/security/auth'
import { adminQuery } from '../../utils/core/db'
import { env } from '../../utils/config/env'
import { metricsSnapshot } from '../../utils/core/metrics'
import { redis } from '../../utils/core/redis'

async function check(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3000) })
    return response.ok
  } catch {
    return false
  }
}

async function pending(stream: string, group: string): Promise<number> {
  try {
    const result = (await redis.xpending(stream, group)) as unknown
    return Array.isArray(result) ? Number(result[0] ?? 0) : 0
  } catch {
    return 0
  }
}

export default defineEventHandler(async (event) => {
  await requireAdmin(event)

  const [models, parser, counts, crawlQueue, ingestQueue, crawlDlq, ingestDlq, states] =
    await Promise.all([
      check(env('MODELS_HEALTH_URL', 'http://models:8000/healthz')),
      check(`${env('PARSER_URL', 'http://parser:8001').replace(/\/$/, '')}/healthz`),
      adminQuery<{
        users: string
        kbs: string
        jobs: string
        running: string
        states: string
      }>(
        `SELECT
           (SELECT count(*)::text FROM users) AS users,
           (SELECT count(*)::text FROM kbs WHERE status = 'active') AS kbs,
           (SELECT count(*)::text FROM crawl_jobs) AS jobs,
           (SELECT count(*)::text FROM crawl_jobs WHERE status IN ('running','waiting_input')) AS running,
           (SELECT count(*)::text FROM crawl_states) AS states`
      ),
      pending('kbqa:crawl:jobs', 'crawl-workers'),
      pending('kbqa:ingest:jobs', 'ingest-workers'),
      redis.xlen('kbqa:crawl:dlq').catch(() => -1),
      redis.xlen('kbqa:ingest:dlq').catch(() => -1),
      redis.get('kbqa:kb-version:global').catch(() => null)
    ])

  return {
    health: { models, parser },
    queues: {
      crawl: crawlQueue,
      ingest: ingestQueue,
      crawlDlq,
      ingestDlq
    },
    counts: {
      users: Number(counts.rows[0]?.users ?? 0),
      kbs: Number(counts.rows[0]?.kbs ?? 0),
      jobs: Number(counts.rows[0]?.jobs ?? 0),
      runningJobs: Number(counts.rows[0]?.running ?? 0),
      storageStates: Number(counts.rows[0]?.states ?? 0)
    },
    flags: {
      cache: env('CACHE_ENABLED', 'true') !== 'false',
      rerank: env('RERANK_ENABLED', 'true') !== 'false',
      analysis: env('ANALYSIS_ENABLED', 'true') !== 'false'
    },
    metrics: metricsSnapshot(),
    time: new Date().toISOString()
  }
})
