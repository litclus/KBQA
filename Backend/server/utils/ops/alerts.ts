import { adminQuery } from '../core/db'
import { env, intEnv } from '../config/env'
import { redis } from '../core/redis'

export interface Alert {
  id: string
  severity: 'critical' | 'warning' | 'info'
  title: string
  detail: string
  value: number
  threshold: number
}

export interface AlertReport {
  alerts: Alert[]
  status: 'ok' | 'warning' | 'critical'
  thresholds: {
    queueThreshold: number
    queueCritical: number
    staleMinutes: number
    failedJobsThreshold: number
    failedEvalsThreshold: number
  }
  checkedAt: string
}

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

async function xlen(stream: string): Promise<number> {
  try {
    return await redis.xlen(stream)
  } catch {
    return 0
  }
}

export async function computeAlerts(): Promise<AlertReport> {
  const queueThreshold = intEnv('ALERT_QUEUE_PENDING', 50)
  const queueCritical = intEnv('ALERT_QUEUE_CRITICAL', 200)
  const staleMinutes = intEnv('ALERT_STALE_JOB_MINUTES', 30)
  const failedJobsThreshold = intEnv('ALERT_FAILED_JOBS_1H', 5)
  const failedEvalsThreshold = intEnv('ALERT_FAILED_EVALS_24H', 3)

  const [
    crawlPending,
    ingestPending,
    crawlDlq,
    ingestDlq,
    stale,
    failedJobs,
    failedEvals,
    modelsUp,
    parserUp
  ] = await Promise.all([
    pending('kbqa:crawl:jobs', 'crawl-workers'),
    pending('kbqa:ingest:jobs', 'ingest-workers'),
    xlen('kbqa:crawl:dlq'),
    xlen('kbqa:ingest:dlq'),
    adminQuery<{ count: string }>(
      `SELECT count(*)::text AS count FROM crawl_jobs
        WHERE status IN ('running','waiting_input')
          AND started_at < now() - make_interval(mins => $1)`,
      [staleMinutes]
    ),
    adminQuery<{ count: string }>(
      `SELECT count(*)::text AS count FROM crawl_jobs
        WHERE status = 'failed' AND finished_at > now() - interval '1 hour'`
    ),
    adminQuery<{ count: string }>(
      `SELECT count(*)::text AS count FROM eval_runs
        WHERE status = 'failed' AND created_at > now() - interval '24 hours'`
    ),
    check(env('MODELS_HEALTH_URL', 'http://models:8000/healthz')),
    check(`${env('PARSER_URL', 'http://parser:8001').replace(/\/$/, '')}/healthz`)
  ])

  const alerts: Alert[] = []
  const push = (alert: Alert) => alerts.push(alert)

  if (!modelsUp) {
    push({
      id: 'models-down',
      severity: 'critical',
      title: 'Embedding/Reranker 服务不可用',
      detail: 'models 健康检查失败，检索和对话会降级或失败。',
      value: 0,
      threshold: 1
    })
  }
  if (!parserUp) {
    push({
      id: 'parser-down',
      severity: 'warning',
      title: '文档解析服务不可用',
      detail: 'parser 健康检查失败，PDF/DOCX 入库会失败。',
      value: 0,
      threshold: 1
    })
  }
  if (crawlPending > queueThreshold) {
    push({
      id: 'crawl-queue',
      severity: crawlPending > queueCritical ? 'critical' : 'warning',
      title: '爬取队列积压',
      detail: `crawl 队列有 ${crawlPending} 条待确认消息。`,
      value: crawlPending,
      threshold: queueThreshold
    })
  }
  if (ingestPending > queueThreshold) {
    push({
      id: 'ingest-queue',
      severity: ingestPending > queueCritical ? 'critical' : 'warning',
      title: '入库队列积压',
      detail: `ingest 队列有 ${ingestPending} 条待确认消息。`,
      value: ingestPending,
      threshold: queueThreshold
    })
  }
  if (crawlDlq > 0 || ingestDlq > 0) {
    push({
      id: 'dlq',
      severity: 'warning',
      title: '存在死信任务',
      detail: `crawl DLQ ${crawlDlq} 条，ingest DLQ ${ingestDlq} 条。`,
      value: crawlDlq + ingestDlq,
      threshold: 0
    })
  }
  const staleCount = Number(stale.rows[0]?.count ?? 0)
  if (staleCount > 0) {
    push({
      id: 'stale-jobs',
      severity: 'warning',
      title: '任务长时间无进展',
      detail: `${staleCount} 个任务运行超过 ${staleMinutes} 分钟。`,
      value: staleCount,
      threshold: staleMinutes
    })
  }
  const failedJobCount = Number(failedJobs.rows[0]?.count ?? 0)
  if (failedJobCount > failedJobsThreshold) {
    push({
      id: 'failed-jobs',
      severity: 'warning',
      title: '最近一小时失败任务偏多',
      detail: `过去 1 小时有 ${failedJobCount} 个爬取任务失败。`,
      value: failedJobCount,
      threshold: failedJobsThreshold
    })
  }
  const failedEvalCount = Number(failedEvals.rows[0]?.count ?? 0)
  if (failedEvalCount > failedEvalsThreshold) {
    push({
      id: 'failed-evals',
      severity: 'warning',
      title: '最近 24 小时评测失败偏多',
      detail: `过去 24 小时有 ${failedEvalCount} 次评测失败。`,
      value: failedEvalCount,
      threshold: failedEvalsThreshold
    })
  }

  return {
    alerts,
    status: alerts.some((alert) => alert.severity === 'critical')
      ? 'critical'
      : alerts.length
        ? 'warning'
        : 'ok',
    thresholds: {
      queueThreshold,
      queueCritical,
      staleMinutes,
      failedJobsThreshold,
      failedEvalsThreshold
    },
    checkedAt: new Date().toISOString()
  }
}
