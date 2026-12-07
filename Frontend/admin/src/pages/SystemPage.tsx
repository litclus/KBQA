import { useEffect, useState } from 'react'
import { api } from '../api'
import { Select } from '../Select'
import { errorMessage } from '../useKbs'
import { toast } from '../toast'

type SystemInfo = {
  health: { models: boolean; parser: boolean }
  queues: { crawl: number; ingest: number; crawlDlq: number; ingestDlq: number }
  counts: { users: number; kbs: number; jobs: number; runningJobs: number; storageStates: number }
  flags: { cache: boolean; rerank: boolean; analysis: boolean }
  metrics: { uptimeSeconds: number; requests: number; durationMs: number }
  time: string
}

type Alert = { id: string; severity: string; title: string; detail: string; value: number; threshold: number }
type AlertReport = { alerts: Alert[]; status: string; checkedAt: string }
type Sample = { time: string; crawlPending?: number; ingestPending?: number; jobs?: Record<string, number> }

const Series = ({ values, color }: { values: number[]; color: string }) => {
  if (values.length < 2) return null
  const max = Math.max(1, ...values)
  const points = values
    .map((value, index) => {
      const x = 8 + (index / (values.length - 1)) * 584
      const y = 142 - (value / max) * 134
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
  return <polyline points={points} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
}

export const SystemPage = () => {
  const [system, setSystem] = useState<SystemInfo | null>(null)
  const [alerts, setAlerts] = useState<AlertReport | null>(null)
  const [samples, setSamples] = useState<Sample[]>([])
  const [hours, setHours] = useState(24)

  const load = async () => {
    try {
      const [systemResult, alertResult, history] = await Promise.all([
        api<SystemInfo>('/admin/system'),
        api<AlertReport>('/admin/alerts'),
        api<{ samples: Sample[] }>(`/admin/metrics/history?hours=${hours}&limit=240`)
      ])
      setSystem(systemResult)
      setAlerts(alertResult)
      setSamples(history.samples)
    } catch (error) {
      toast(errorMessage(error, '加载系统状态失败'), 'error')
    }
  }

  useEffect(() => {
    void load()
  }, [hours])

  return (
    <>
      <section className="card">
        <div className="card-head">
          <div>
            <h3>系统状态</h3>
            <p className="muted small">模型/解析器健康、队列积压和降级开关。</p>
          </div>
          <button className="btn btn-ghost" onClick={load}>刷新</button>
        </div>
        {system ? (
          <>
            <div className="form-row" style={{ gap: 18, marginBottom: 14 }}>
              <span className="checkline"><i className="badge ok">●</i> Models {system.health.models ? 'on' : 'off'}</span>
              <span className="checkline"><i className="badge ok">●</i> Parser {system.health.parser ? 'on' : 'off'}</span>
              <span className="badge">Cache {system.flags.cache ? 'on' : 'off'}</span>
              <span className="badge">Rerank {system.flags.rerank ? 'on' : 'off'}</span>
              <span className="badge">Analysis {system.flags.analysis ? 'on' : 'off'}</span>
            </div>
            <div className="table">
              <div className="row row-head"><span>队列</span><span>待处理</span><span>DLQ</span><span /></div>
              <div className="row"><span>crawl</span><span>{system.queues.crawl}</span><span>{system.queues.crawlDlq}</span><span /></div>
              <div className="row"><span>ingest</span><span>{system.queues.ingest}</span><span>{system.queues.ingestDlq}</span><span /></div>
              <div className="row"><span>用户 / KB / 任务</span><span>{system.counts.users} / {system.counts.kbs} / {system.counts.jobs}</span><span>运行 {system.counts.runningJobs}</span><span /></div>
            </div>
            <p className="muted small" style={{ marginTop: 12 }}>
              运行 {Math.floor(system.metrics.uptimeSeconds / 60)} 分钟 · 请求 {system.metrics.requests} 次 · 平均 {system.metrics.requests ? Math.round(system.metrics.durationMs / system.metrics.requests) : 0}ms
            </p>
          </>
        ) : <p className="muted">加载中…</p>}
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h3>告警</h3>
            <p className="muted small">队列积压、死信、长时间无进展、失败任务和服务健康。</p>
          </div>
          <span className={`badge${alerts?.status === 'ok' ? ' ok' : ''}`}>{alerts?.status ?? '—'}</span>
        </div>
        {alerts?.alerts.length ? alerts.alerts.map((alert) => (
          <div className="notice" key={alert.id} style={{ marginBottom: 8 }}>
            <strong>{alert.title}</strong> · {alert.detail}
          </div>
        )) : <p className="notice">当前没有告警。</p>}
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h3>指标趋势</h3>
            <p className="muted small">最近 {hours} 小时的队列积压与运行中任务。</p>
          </div>
          <Select
            value={String(hours)}
            options={[
              { value: '1', label: '1 小时' },
              { value: '6', label: '6 小时' },
              { value: '24', label: '24 小时' },
              { value: '72', label: '3 天' },
              { value: '168', label: '7 天' }
            ]}
            onChange={(value) => setHours(Number(value))}
            ariaLabel="时间范围"
          />
        </div>
        {samples.length < 2 ? <p className="muted small">样本不足，采样器每分钟写入一次。</p> : (
          <>
            <svg viewBox="0 0 600 160" style={{ width: '100%', height: 160 }}>
              <line x1="8" y1="142" x2="592" y2="142" stroke="var(--dsw-alias-border-l2)" />
              <Series values={samples.map((sample) => Number(sample.crawlPending ?? 0))} color="var(--dsw-static-blue-500)" />
              <Series values={samples.map((sample) => Number(sample.ingestPending ?? 0))} color="var(--dsw-static-amber-500)" />
              <Series values={samples.map((sample) => Number(sample.jobs?.running ?? 0))} color="var(--dsw-static-green-500)" />
            </svg>
            <div className="form-row" style={{ gap: 8 }}>
              <span className="badge">crawl {samples[samples.length - 1]?.crawlPending ?? 0}</span>
              <span className="badge">ingest {samples[samples.length - 1]?.ingestPending ?? 0}</span>
              <span className="badge">running {samples[samples.length - 1]?.jobs?.running ?? 0}</span>
            </div>
          </>
        )}
      </section>
    </>
  )
}
