import { randomUUID } from 'node:crypto'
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

let stopping = false
const intervalSeconds = Math.max(5, intEnv('SCHEDULER_INTERVAL_SECONDS', 15))

interface DueTarget {
  id: string
  kb_id: string
  created_by: string | null
  schedule_minutes: number
}

async function waitForSchema() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const result = await adminPool.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_name = 'crawl_targets' AND column_name = 'schedule_minutes'`
    )
    if (result.rowCount) return
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  throw new Error('crawl schedule schema not ready')
}

async function tick() {
  const client = await adminPool.connect()
  const queued: string[] = []
  try {
    await client.query('BEGIN')
    const due = await client.query<DueTarget>(
      `SELECT id, kb_id, created_by, schedule_minutes
         FROM crawl_targets
        WHERE enabled
          AND schedule_minutes IS NOT NULL
          AND (next_run_at IS NULL OR next_run_at <= now())
        ORDER BY next_run_at NULLS FIRST
        LIMIT 10
        FOR UPDATE SKIP LOCKED`
    )

    for (const target of due.rows) {
      const active = await client.query(
        `SELECT 1 FROM crawl_jobs
          WHERE target_id = $1 AND status IN ('queued','running','waiting_input')
          LIMIT 1`,
        [target.id]
      )
      let created = false
      if (!active.rowCount) {
        const jobId = randomUUID()
        await client.query(
          `INSERT INTO crawl_jobs (id, kb_id, target_id, status, created_by)
           VALUES ($1, $2, $3, 'queued', $4)`,
          [jobId, target.kb_id, target.id, target.created_by]
        )
        queued.push(jobId)
        created = true
      }
      await client.query(
        `UPDATE crawl_targets
            SET next_run_at = now() + make_interval(mins => $2),
                last_run_at = CASE WHEN $3 THEN now() ELSE last_run_at END,
                updated_at = now()
          WHERE id = $1`,
        [target.id, target.schedule_minutes, created]
      )
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }

  for (const jobId of queued) {
    await redis
      .xadd('kbqa:crawl:jobs', 'MAXLEN', '~', '1000', '*', 'data', JSON.stringify({ jobId }))
      .catch((error) => console.error('[scheduler] enqueue failed', jobId, error))
  }
  if (queued.length) console.log(`[scheduler] queued ${queued.length} job(s)`)
}

async function loop() {
  await waitForSchema()
  console.log(`[scheduler] polling every ${intervalSeconds}s`)
  while (!stopping) {
    try {
      await tick()
    } catch (error) {
      console.error('[scheduler] tick failed', error)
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
  console.error('[scheduler] fatal', error)
  await shutdown()
  process.exit(1)
})
