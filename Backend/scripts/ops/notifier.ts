import { config } from 'dotenv'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Redis } from 'ioredis'
import {
  diffAlerts,
  toAlertState,
  type AlertStateItem
} from '../../server/utils/ops/alert-diff'
import { computeAlerts, type Alert } from '../../server/utils/ops/alerts'
import { closeDb } from '../../server/utils/core/db'
import { env, intEnv } from '../../server/utils/config/env'
import { buildWebhookPayload } from '../../server/utils/ops/webhook'

const here = dirname(fileURLToPath(import.meta.url))
config({ path: resolve(here, '../../.env') })

const redis = new Redis(env('REDIS_URL', 'redis://localhost:6379'), {
  maxRetriesPerRequest: null
})

const webhooks = [env('ALERT_WEBHOOK_URL'), ...env('ALERT_WEBHOOK_URLS').split(',')]
  .map((url) => url.trim())
  .filter(Boolean)
const intervalSeconds = Math.max(15, intEnv('ALERT_CHECK_SECONDS', 60))
const cooldownSeconds = Math.max(60, intEnv('ALERT_COOLDOWN_SECONDS', 3600))
const format = env('ALERT_WEBHOOK_FORMAT', 'generic')
const stateKey = 'kbqa:alert:state'

let stopping = false

function parseState(raw: Record<string, string>): Record<string, AlertStateItem> {
  const state: Record<string, AlertStateItem> = {}
  for (const [id, value] of Object.entries(raw)) {
    try {
      state[id] = JSON.parse(value) as AlertStateItem
    } catch {
      state[id] = { title: id, severity: 'warning' }
    }
  }
  return state
}

async function send(url: string, payload: unknown) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000)
  })
  if (!response.ok) throw new Error(`webhook ${url} returned ${response.status}`)
}

async function tick() {
  if (!webhooks.length) return
  const report = await computeAlerts()
  const previous = parseState(await redis.hgetall(stateKey))
  const { fresh, recovered } = diffAlerts(previous, report.alerts)

  const claimed: Alert[] = []
  for (const alert of fresh) {
    const claimedOk = await redis.set(
      `kbqa:alert:notified:${alert.id}`,
      '1',
      'EX',
      cooldownSeconds,
      'NX'
    )
    if (claimedOk === 'OK') claimed.push(alert)
  }

  const lines = [
    ...claimed.map((alert) => `[${alert.severity}] ${alert.title}：${alert.detail}`),
    ...recovered.map((alert) => `[recovered] ${alert.title} 已恢复`)
  ]
  if (!lines.length) return

  const payload = buildWebhookPayload(format, lines.join('\n'), {
    status: report.status,
    alerts: claimed,
    recovered: recovered.map((alert) => alert.id),
    checkedAt: report.checkedAt
  })

  const results = await Promise.allSettled(webhooks.map((url) => send(url, payload)))
  const delivered = results.filter((result) => result.status === 'fulfilled').length
  if (!delivered) {
    for (const alert of claimed) {
      await redis.del(`kbqa:alert:notified:${alert.id}`).catch(() => undefined)
    }
    throw new Error('all alert webhooks failed')
  }
  if (delivered < results.length) {
    console.warn(`[notifier] delivered to ${delivered}/${results.length} webhook(s)`)
  }

  await redis.del(stateKey)
  const state: Record<string, string> = {}
  for (const [id, value] of Object.entries(toAlertState(report.alerts))) {
    state[id] = JSON.stringify(value)
  }
  if (Object.keys(state).length) await redis.hset(stateKey, state)
  console.log(
    `[notifier] sent ${claimed.length} new, ${recovered.length} recovered, ` +
      `${delivered}/${results.length} channel(s)`
  )
}

async function loop() {
  if (!webhooks.length) {
    console.log('[notifier] no ALERT_WEBHOOK_URL(S) configured; notifications disabled')
  } else {
    console.log(`[notifier] checking every ${intervalSeconds}s on ${webhooks.length} channel(s)`)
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
