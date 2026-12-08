import { config } from 'dotenv'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Redis } from 'ioredis'
import { adminPool, closeDb } from '../../server/utils/core/db'
import { env, intEnv } from '../../server/utils/config/env'

const here = dirname(fileURLToPath(import.meta.url))
config({ path: resolve(here, '../../.env') })

const redis = new Redis(env('REDIS_URL', 'redis://localhost:6379'), {
  maxRetriesPerRequest: null
})
const intervalSeconds = Math.max(10, intEnv('METRICS_SAMPLE_SECONDS', 60))
const retentionHours = Math.max(1, intEnv('METRICS_RETENTION_HOURS', 168))

let stopping = false

async function waitForSchema() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const result = await adminPool.query(`SELECT to_regclass('public.metric_samples') AS table`)
    if (result.rows[0]?.table) return
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  throw new Error('metric_samples table not ready')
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

function counts(rows: Array<{ status: string; count: string }>) {
  return Object.fromEntries(rows.map((row) => [row.status, Number(row.count)]))
}

async function sample() {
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

  const metrics = {
    crawlPending,
    ingestPending,
    crawlDlq,
    ingestDlq,
    jobs: counts(jobs.rows),
    evals: counts(evals.rows)
  }
  await adminPool.query(`INSERT INTO metric_samples (metrics) VALUES ($1::jsonb)`, [
    JSON.stringify(metrics)
  ])
  await adminPool.query(
    `DELETE FROM metric_samples WHERE created_at < now() - make_interval(hours => $1)`,
    [retentionHours]
  )
  console.log(
    `[metrics] sampled crawl=${crawlPending} ingest=${ingestPending} jobs=${jobs.rows.length}`
  )
}

async function loop() {
  await waitForSchema()
  console.log(`[metrics] sampling every ${intervalSeconds}s, keeping ${retentionHours}h`)
  while (!stopping) {
    try {
      await sample()
    } catch (error) {
      console.error('[metrics] sample failed', error)
    }
    await new Promise((resolve) => setTimeout(resolve, intervalSeconds * 1000))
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
  console.error('[metrics] fatal', error)
  await shutdown()
  process.exit(1)
})
