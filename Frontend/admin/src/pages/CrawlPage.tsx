import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { Select } from '../Select'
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
  stats?: Record<string, unknown>
  createdAt: string
}

type AuthField = {
  name: string
  label: string
  type: 'text' | 'password' | 'captcha' | 'hidden' | 'submit'
  selector: string
  placeholder?: string
}

type DocCandidate = {
  id: string
  url: string
  title?: string
  type: string
  sizeBytes?: number
}

type CrawlEvent = {
  type: string
  at?: string
  screenshot?: string
  done?: number
  queued?: number
  fields?: AuthField[]
  captcha?: string
  ok?: boolean
  docs?: DocCandidate[]
  error?: string
  [key: string]: unknown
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

  const [liveJobId, setLiveJobId] = useState('')
  const [status, setStatus] = useState('idle')
  const [events, setEvents] = useState<CrawlEvent[]>([])
  const [screenshot, setScreenshot] = useState('')
  const [auth, setAuth] = useState<{
    screenshot?: string
    captcha?: string
    fields: AuthField[]
    values: Record<string, string>
  } | null>(null)
  const [docs, setDocs] = useState<DocCandidate[]>([])
  const [selectedDocs, setSelectedDocs] = useState<string[]>([])
  const [progress, setProgress] = useState({ done: 0, queued: 0 })
  const socketRef = useRef<WebSocket | null>(null)
  const endedRef = useRef(false)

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

  useEffect(
    () => () => {
      socketRef.current?.close()
    },
    []
  )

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
      const result = await api<{ job: Job }>(`/kbs/${kbId}/crawl-jobs`, {
        method: 'POST',
        body: JSON.stringify({ targetId: target.id })
      })
      await load()
      toast('任务已入队', 'success')
      await connect(result.job.id)
    } catch (error) {
      toast(errorMessage(error, '启动失败'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const replay = async (job: Job) => {
    try {
      const result = await api<{ job: Job }>(`/crawl/jobs/${job.id}/replay`, { method: 'POST' })
      await load()
      toast('任务已重放', 'success')
      await connect(result.job.id)
    } catch (error) {
      toast(errorMessage(error, '重放失败'), 'error')
    }
  }

  const closeSocket = () => {
    if (socketRef.current) {
      socketRef.current.onclose = null
      socketRef.current.close()
      socketRef.current = null
    }
  }

  const connect = async (jobId: string) => {
    closeSocket()
    endedRef.current = false
    setLiveJobId(jobId)
    setStatus('connecting')
    setEvents([])
    setScreenshot('')
    setAuth(null)
    setDocs([])
    setSelectedDocs([])
    setProgress({ done: 0, queued: 0 })
    try {
      const ticket = await api<{ ticket: string }>(`/crawl/jobs/${jobId}/ws-ticket`, { method: 'POST' })
      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws'
      const socket = new WebSocket(`${protocol}://${window.location.host}/ws?ticket=${encodeURIComponent(ticket.ticket)}`)
      socketRef.current = socket
      socket.onopen = () => setStatus('live')
      socket.onmessage = (message) => {
        try {
          handleEvent(JSON.parse(message.data) as CrawlEvent)
        } catch {
          // Ignore malformed frames.
        }
      }
      socket.onclose = () => {
        if (!endedRef.current) setStatus('disconnected')
      }
    } catch (error) {
      setStatus('error')
      toast(errorMessage(error, '连接实时事件失败'), 'error')
    }
  }

  const handleEvent = (event: CrawlEvent) => {
    setEvents((prev) => [...prev.slice(-199), event])
    if (event.type === 'page.navigated' && typeof event.screenshot === 'string') {
      setScreenshot(event.screenshot)
    }
    if (event.type === 'job.progress') {
      setProgress({ done: Number(event.done || 0), queued: Number(event.queued || 0) })
    }
    if (event.type === 'auth.required') {
      const fields = event.fields ?? []
      setAuth({
        screenshot: event.screenshot,
        captcha: event.captcha,
        fields,
        values: Object.fromEntries(fields.map((field) => [field.name, '']))
      })
      if (event.screenshot) setScreenshot(event.screenshot)
      setStatus('等待登录')
    }
    if (event.type === 'auth.result') {
      if (event.ok) setAuth(null)
      setStatus(event.ok ? 'live' : '等待登录')
    }
    if (event.type === 'docs.found') {
      const found = event.docs ?? []
      setDocs(found)
      setSelectedDocs(found.map((doc) => doc.id))
      setStatus('等待选择文档')
    }
    if (event.type === 'job.finished') {
      endedRef.current = true
      setStatus('done')
      void load()
    }
    if (event.type === 'job.failed') {
      endedRef.current = true
      setStatus('failed')
      toast(String(event.error || '任务失败'), 'error')
    }
  }

  const sendInput = (payload: unknown) => {
    const socket = socketRef.current
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      toast('实时连接未建立', 'error')
      return
    }
    socket.send(JSON.stringify(payload))
  }

  const submitAuth = () => {
    if (!auth) return
    sendInput({ type: 'auth.submit', values: auth.values })
    setStatus('登录中…')
  }

  const submitDocs = () => {
    sendInput({ type: 'docs.select', ids: selectedDocs })
    setDocs([])
    setStatus('live')
  }

  const skipDocs = () => {
    sendInput({ type: 'docs.select', ids: [] })
    setDocs([])
    setStatus('live')
  }

  const cancelCurrent = async () => {
    if (!liveJobId) return
    await api(`/crawl/jobs/${liveJobId}/cancel`, { method: 'POST' }).catch(() => undefined)
    setStatus('cancelling')
  }

  return (
    <>
      <section className="card">
        <div className="card-head">
          <div><h3>爬取</h3><p className="muted small">Playwright 抓取、实时截图、登录/验证码回传、文档发现与勾选。</p></div>
          <Select
            value={kbId}
            options={kbs.map((kb) => ({ value: kb.id, label: kb.name }))}
            onChange={setKbId}
            ariaLabel="知识库"
          />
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
        <div className="card-head">
          <div><h3>任务与实时事件</h3><p className="muted small">点击“实时”查看截图、登录、验证码和文档勾选。</p></div>
          <span className={`badge${status === 'done' ? ' ok' : ''}`}>{status}</span>
        </div>
        <div className="table">
          <div className="row row-head"><span>任务</span><span>状态</span><span>时间</span><span /></div>
          {jobs.map((job) => (
            <div className="row" key={job.id}>
              <span className="mono small">{job.id.slice(0, 8)}</span>
              <span><span className="badge">{job.status}</span></span>
              <span className="muted small">{new Date(job.createdAt).toLocaleString()}</span>
              <span className="row-actions">
                <button className="btn btn-ghost" onClick={() => connect(job.id)}>实时</button>
                <button className="btn btn-ghost" disabled={!job.targetId} onClick={() => replay(job)}>重放</button>
              </span>
            </div>
          ))}
          {!jobs.length ? <p className="empty">还没有任务。</p> : null}
        </div>

        {liveJobId ? (
          <div className="crawl-live">
            <div className="crawl-live-toolbar">
              <span className="mono small">job: {liveJobId.slice(0, 8)}</span>
              <span className="mono small">pages {progress.done} · queue {progress.queued}</span>
              <button className="btn btn-ghost btn-danger" onClick={cancelCurrent}>停止</button>
            </div>

            {screenshot ? (
              <div className="crawl-shot"><img src={screenshot} alt="live browser screenshot" /></div>
            ) : (
              <div className="crawl-placeholder">连接后这里显示实时页面截图。</div>
            )}

            {auth ? (
              <div className="crawl-auth">
                <strong>需要登录</strong>
                {auth.captcha ? <img className="crawl-captcha" src={auth.captcha} alt="captcha" /> : null}
                <div className="form-row">
                  {auth.fields.map((field) => (
                    <label className="field grow" key={field.name}>
                      <span>{field.label}</span>
                      <input
                        type={field.type === 'password' ? 'password' : 'text'}
                        value={auth.values[field.name] ?? ''}
                        placeholder={field.placeholder || field.name}
                        onChange={(event) =>
                          setAuth((prev) =>
                            prev
                              ? { ...prev, values: { ...prev.values, [field.name]: event.target.value } }
                              : prev
                          )
                        }
                      />
                    </label>
                  ))}
                  <button className="btn btn-primary" onClick={submitAuth}>提交登录</button>
                </div>
              </div>
            ) : null}

            {docs.length ? (
              <div className="crawl-docs">
                <strong>发现 {docs.length} 个文档</strong>
                <div className="crawl-doc-list">
                  {docs.map((doc) => (
                    <label className="checkline" key={doc.id}>
                      <input
                        type="checkbox"
                        checked={selectedDocs.includes(doc.id)}
                        onChange={(event) =>
                          setSelectedDocs((prev) =>
                            event.target.checked ? [...prev, doc.id] : prev.filter((id) => id !== doc.id)
                          )
                        }
                      />
                      <span>{doc.title || doc.url}</span>
                      <span className="muted small">{doc.type}</span>
                    </label>
                  ))}
                </div>
                <div className="form-row">
                  <button className="btn btn-primary" onClick={submitDocs}>加入选中文档</button>
                  <button className="btn btn-ghost" onClick={skipDocs}>跳过</button>
                </div>
              </div>
            ) : null}

            <div className="crawl-events">
              {events.slice(-30).map((event, index) => (
                <div className="crawl-event" key={`${event.type}-${index}`}>
                  <span className="mono small">{event.type}</span>
                  {event.at ? <span className="muted small">{event.at}</span> : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </section>
    </>
  )
}
