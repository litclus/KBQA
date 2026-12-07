import { config } from 'dotenv'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Redis } from 'ioredis'
import { computeAlerts } from '../server/utils/alerts'
import { closeDb } from '../server/utils/db'
import { env, intEnv } from '../server/utils/env'

const here = dirname(fileURLToPath(import.meta.url))
config({ path: resolve(here, '../../.env') })

const redis = new Redis(env('REDIS_URL', 'redis://localhost:6379'), {
  maxRetriesPerRequest: null
})
const webhook = env('ALERT_WEBHOOK_URL')
const intervalSeconds = Math.max(15, intEnv('ALERT_CHECK_SECONDS', 60))
const cooldownSeconds = Math.max(60, intEnv('ALERT_COOLDOWN_SECONDS', 3600))

let stopping = false

async function tick() {
  if (!webhook) return
  const report = await computeAlerts()
  if (!report.alerts.length) return

  const fresh = []
  for (const alert of report.alerts) {
    const key = `kbqa:alert:notified:${alert.id}`
    const claimed = await redis.set(key, '1', 'EX', cooldownSeconds, 'NX')
    if (claimed === 'OK') fresh.push(alert)
  }
  if (!fresh.length) return

  const text = fresh
    .map((alert) => `[${alert.severity}] ${alert.title}：${alert.detail}`)
    .join('\n')
  try {
    const response = await fetch(webhook, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text,
        status: report.status,
        alerts: fresh,
        checkedAt: report.checkedAt
      }),
      signal: AbortSignal.timeout(10_000)
    })
    if (!response.ok) throw new Error(`webhook returned ${response.status}`)
    console.log(`[notifier] sent ${fresh.length} alert(s)`)
  } catch (error) {
    for (const alert of fresh) {
      await redis.del(`kbqa:alert:notified:${alert.id}`).catch(() => undefined)
    }
    throw error
  }
}

async function loop() {
  if (!webhook) {
    console.log('[notifier] ALERT_WEBHOOK_URL not configured; notifications disabled')
  } else {
    console.log(`[notifier] checking every ${intervalSeconds}s`)
  }
  while (!stopping) {
    try {
      await tick()
    } catch (error) {
      console.error('[notifier] tick failed', error)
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
  console.error('[notifier] fatal', error)
  await shutdown()
  process.exit(1)
})
