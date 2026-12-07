/**
 * Phase 1 scaffold.
 *
 * Phase 2 wires this process to Redis Streams (`kbqa:crawl:jobs`) and the
 * Playwright pipeline: navigation, screenshots, login/captcha relay, document
 * discovery and incremental snapshots. The process is intentionally inert for
 * now so the image can boot and be health-checked before the crawl protocol
 * lands.
 */
import { Redis } from 'ioredis'

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379'
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 2, lazyConnect: true })

async function main() {
  await redis.connect().catch(() => undefined)
  console.log('[crawler] phase 1 scaffold ready')
  console.log('[crawler] redis:', redisUrl)

  const tick = setInterval(() => {
    // Keep the process alive and give Docker something to observe.
    process.stdout.write('')
  }, 30_000)

  const shutdown = async () => {
    clearInterval(tick)
    await redis.quit().catch(() => undefined)
    process.exit(0)
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((error) => {
  console.error('[crawler] fatal', error)
  process.exit(1)
})
