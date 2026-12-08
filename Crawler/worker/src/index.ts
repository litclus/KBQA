import { Redis } from 'ioredis'
import { assertWorkerConfig, REDIS_URL } from './shared/env'
import { closeDb } from './shared/db'
import { runCrawl } from './crawl/crawler'

assertWorkerConfig()
const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null })
const consumer = `crawl-worker-${process.pid}`
let stopping = false

async function ensureGroup(): Promise<void> {
  try {
    await redis.xgroup('CREATE', 'kbqa:crawl:jobs', 'crawl-workers', '$', 'MKSTREAM')
    console.log('[crawler] created consumer group crawl-workers')
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('BUSYGROUP')) throw error
  }
}

async function loop(): Promise<void> {
  await ensureGroup()
  console.log(`[crawler] consuming kbqa:crawl:jobs as ${consumer}`)

  while (!stopping) {
    const response = (await redis.xreadgroup(
      'GROUP',
      'crawl-workers',
      consumer,
      'COUNT',
      1,
      'BLOCK',
      5000,
      'STREAMS',
      'kbqa:crawl:jobs',
      '>'
    )) as unknown as Array<[string, Array<[string, string[]]>]> | null

    if (!response) continue

    for (const [, messages] of response) {
      for (const [id, fields] of messages) {
        const raw = fields[1]
        if (!raw) {
          await redis.xack('kbqa:crawl:jobs', 'crawl-workers', id)
          continue
        }

        let jobId: string | undefined
        try {
          jobId = (JSON.parse(raw) as { jobId?: string }).jobId
          if (!jobId) throw new Error('job payload has no jobId')
          console.log(`[crawler] starting ${jobId}`)
          await runCrawl(jobId, redis)
          console.log(`[crawler] finished ${jobId}`)
        } catch (error) {
          console.error(`[crawler] job ${jobId ?? id} failed`, error)
          if (jobId) {
            const { pool } = await import('./shared/db')
            await pool
              .query(
                `UPDATE crawl_jobs SET status = 'failed', error = $2, finished_at = now() WHERE id = $1`,
                [jobId, error instanceof Error ? error.message : String(error)]
              )
              .catch(() => undefined)
            await redis
              .xadd(
                'kbqa:crawl:dlq',
                'MAXLEN',
                '~',
                '1000',
                '*',
                'data',
                JSON.stringify({ jobId, error: String(error) })
              )
              .catch(() => undefined)
          }
        } finally {
          await redis.xack('kbqa:crawl:jobs', 'crawl-workers', id)
        }
      }
    }
  }
}

async function shutdown(): Promise<void> {
  stopping = true
  await redis.quit().catch(() => undefined)
  await closeDb().catch(() => undefined)
}

process.on('SIGINT', () => void shutdown().then(() => process.exit(0)))
process.on('SIGTERM', () => void shutdown().then(() => process.exit(0)))

loop().catch(async (error) => {
  console.error('[crawler] fatal', error)
  await shutdown()
  process.exit(1)
})
