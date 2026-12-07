import { useEffect, useState } from 'react'
import { api } from '../api'
import { toast } from '../toast'
import { errorMessage, useKbs } from '../useKbs'

type Target = {
  id: string
  name: string
  recipe: { seedUrls: string[] }
  enabled: boolean
  scheduleMinutes?: number | null
  nextRunAt?: string | null
}

type Job = {
  id: string
  targetId?: string | null
  status: string
  createdAt: string
}

export const CrawlPage = () => {
  const { kbs } = useKbs()
  const [kbId, setKbId] = useState('')
  const [targets, setTargets] = useState<Target[]>([])
  const [jobs, setJobs] = useState<Job[]>([])
  const [url, setUrl] = useState('')
  const [maxPages, setMaxPages] = useState(20)
  const [scheduleMinutes, setScheduleMinutes] = useState<number | ''>('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!kbId && kbs[0]) setKbId(kbs[0].id)
  }, [kbs, kbId])

  const load = async () => {
    if (!kbId) return
    try {
      const [targetResult, jobResult] = await Promise.all([
        api<{ targets: Target[] }>(`/kbs/${kbId}/crawl-targets?limit=50`),
        api<{ jobs: Job[] }>(`/kbs/${kbId}/crawl-jobs?limit=20`)
      ])
      setTargets(targetResult.targets)
      setJobs(jobResult.jobs)
    } catch (error) {
      toast(errorMessage(error, '加载爬取数据失败'), 'error')
    }
  }

  useEffect(() => {
    void load()
  }, [kbId])

  const createTarget = async () => {
    if (!url.trim()) return
    setBusy(true)
    try {
      await api(`/kbs/${kbId}/crawl-targets`, {
        method: 'POST',
        body: JSON.stringify({
          name: (() => {
            try {
              return new URL(url.trim()).hostname
            } catch {
              return url.trim()
            }
          })(),
          recipe: {
            seedUrls: [url.trim()],
            maxPages,
            maxDepth: 2,
            delayMs: 300,
            waitUntil: 'networkidle',
            auth: { mode: 'interactive' },
            documentPolicy: {
              discover: true,
              autoInclude: false,
              confirm: true,
              extensions: ['.pdf', '.doc', '.docx', '.txt', '.md'],
              maxFileSizeMB: 50
            }
          },
          scheduleMinutes: scheduleMinutes === '' ? null : Number(scheduleMinutes)
        })
      })
      setUrl('')
      setScheduleMinutes('')
      await load()
      toast('爬取目标已创建', 'success')
    } catch (error) {
      toast(errorMessage(error, '创建失败'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const startJob = async (target: Target) => {
    setBusy(true)
    try {
      await api(`/kbs/${kbId}/crawl-jobs`, {
        method: 'POST',
        body: JSON.stringify({ targetId: target.id })
      })
      await load()
      toast('任务已入队', 'success')
    } catch (error) {
      toast(errorMessage(error, '启动失败'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const replay = async (job: Job) => {
    try {
      await api(`/crawl/jobs/${job.id}/replay`, { method: 'POST' })
      await load()
      toast('任务已重放', 'success')
    } catch (error) {
      toast(errorMessage(error, '重放失败'), 'error')
    }
  }

  return (
    <>
      <section className="card">
        <div className="card-head">
          <div><h3>爬取</h3><p className="muted small">Playwright 抓取、文档发现与入库；实时截图在任务运行页查看。</p></div>
          <select className="input" style={{ width: 220 }} value={kbId} onChange={(event) => setKbId(event.target.value)}>
            {kbs.map((kb) => <option key={kb.id} value={kb.id}>{kb.name}</option>)}
          </select>
        </div>
        <div className="form-row">
          <label className="field grow"><span>入口 URL</span><input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com/docs" /></label>
          <label className="field" style={{ width: 110 }}><span>最多页面</span><input type="number" min={1} max={500} value={maxPages} onChange={(event) => setMaxPages(event.target.valueAsNumber)} /></label>
          <label className="field" style={{ width: 150 }}><span>定时间隔(分钟)</span><input type="number" min={1} max={10080} value={scheduleMinutes} onChange={(event) => setScheduleMinutes(event.target.value === '' ? '' : event.target.valueAsNumber)} placeholder="不定时" /></label>
          <button className="btn btn-primary" disabled={busy} onClick={createTarget}>创建目标</button>
        </div>
      </section>

      <section className="card">
        <div className="card-head"><div><h3>目标</h3><p className="muted small">可手动开始，也可以设置定时间隔。</p></div></div>
        <div className="table">
          <div className="row row-head"><span>目标</span><span>入口</span><span>定时</span><span /></div>
          {targets.map((target) => (
            <div className="row" key={target.id}>
              <span>{target.name}<small className="muted" style={{ display: 'block' }}>{target.enabled ? 'enabled' : 'disabled'}</small></span>
              <span className="mono small">{target.recipe.seedUrls.join(', ')}</span>
              <span className="muted small">{target.scheduleMinutes ? `每 ${target.scheduleMinutes} 分钟` : '未设置'}</span>
              <span className="row-actions"><button className="btn btn-ghost" disabled={busy} onClick={() => startJob(target)}>开始爬取</button></span>
            </div>
          ))}
          {!targets.length ? <p className="empty">还没有爬取目标。</p> : null}
        </div>
      </section>

      <section className="card">
        <div className="card-head"><div><h3>最近任务</h3><p className="muted small">队列状态与重放。</p></div></div>
        <div className="table">
          <div className="row row-head"><span>任务</span><span>状态</span><span>时间</span><span /></div>
          {jobs.map((job) => (
            <div className="row" key={job.id}>
              <span className="mono small">{job.id.slice(0, 8)}</span>
              <span><span className="badge">{job.status}</span></span>
              <span className="muted small">{new Date(job.createdAt).toLocaleString()}</span>
              <span className="row-actions"><button className="btn btn-ghost" disabled={!job.targetId} onClick={() => replay(job)}>重放</button></span>
            </div>
          ))}
          {!jobs.length ? <p className="empty">还没有任务。</p> : null}
        </div>
      </section>
    </>
  )
}
