import { useEffect, useState } from 'react'
import { api } from '../api'
import { toast } from '../toast'
import { errorMessage, useKbs } from '../useKbs'

type EvalCase = { id: string; question: string; expectedUrl?: string | null; expectedTitle?: string | null }
type EvalRun = {
  id: string
  k: number
  total: number
  progress: number
  hitAtK: number
  hitRate: number
  status: string
  error?: string | null
  settings?: Record<string, unknown>
  detail: Array<{ caseId: string; question: string; hit: boolean }>
}
type Recommendation = { runId: string; k: number; hitRate: number; settings: Record<string, unknown> } | null

export const EvalPage = () => {
  const { kbs } = useKbs()
  const [kbId, setKbId] = useState('')
  const [cases, setCases] = useState<EvalCase[]>([])
  const [runs, setRuns] = useState<EvalRun[]>([])
  const [question, setQuestion] = useState('')
  const [expectedTitle, setExpectedTitle] = useState('')
  const [k, setK] = useState(5)
  const [busy, setBusy] = useState(false)
  const [recommendation, setRecommendation] = useState<Recommendation>(null)

  useEffect(() => {
    if (!kbId && kbs[0]) setKbId(kbs[0].id)
  }, [kbs, kbId])

  const load = async () => {
    if (!kbId) return
    try {
      const [caseResult, runResult, rec] = await Promise.all([
        api<{ cases: EvalCase[] }>(`/kbs/${kbId}/eval-cases?limit=100`),
        api<{ runs: EvalRun[] }>(`/kbs/${kbId}/eval-runs?limit=20`),
        api<{ recommendation: Recommendation }>(`/kbs/${kbId}/eval-runs/recommendation`)
      ])
      setCases(caseResult.cases)
      setRuns(runResult.runs)
      setRecommendation(rec.recommendation)
    } catch (error) {
      toast(errorMessage(error, '加载评测失败'), 'error')
    }
  }

  useEffect(() => {
    void load()
  }, [kbId])

  const addCase = async () => {
    if (!question.trim() || !expectedTitle.trim()) return
    setBusy(true)
    try {
      await api(`/kbs/${kbId}/eval-cases`, {
        method: 'POST',
        body: JSON.stringify({ question: question.trim(), expectedTitle: expectedTitle.trim() })
      })
      setQuestion('')
      setExpectedTitle('')
      await load()
      toast('用例已添加', 'success')
    } catch (error) {
      toast(errorMessage(error, '添加失败'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const removeCase = async (item: EvalCase) => {
    try {
      await api(`/kbs/${kbId}/eval-cases/${item.id}`, { method: 'DELETE' })
      await load()
    } catch (error) {
      toast(errorMessage(error, '删除失败'), 'error')
    }
  }

  const poll = async (id: string) => {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1000))
      try {
        const result = await api<{ run: EvalRun }>(`/kbs/${kbId}/eval-runs/${id}`)
        setRuns((prev) => prev.map((run) => (run.id === id ? result.run : run)))
        if (result.run.status === 'done' || result.run.status === 'failed') return
      } catch {
        return
      }
    }
  }

  const run = async () => {
    setBusy(true)
    try {
      const result = await api<{ run: EvalRun }>(`/kbs/${kbId}/eval-runs`, {
        method: 'POST',
        body: JSON.stringify({ k })
      })
      setRuns((prev) => [result.run, ...prev])
      await poll(result.run.id)
      await load()
    } catch (error) {
      toast(errorMessage(error, '评测失败'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const applyRecommendation = async () => {
    if (!recommendation) return
    try {
      await api(`/kbs/${kbId}/settings`, {
        method: 'PATCH',
        body: JSON.stringify(recommendation.settings)
      })
      toast('推荐策略已应用', 'success')
    } catch (error) {
      toast(errorMessage(error, '应用失败'), 'error')
    }
  }

  return (
    <>
      <section className="card">
        <div className="card-head">
          <div><h3>评测集</h3><p className="muted small">用固定问题检查 TopK 是否命中预期页面/标题，不调用生成模型。</p></div>
          <select className="input" style={{ width: 220 }} value={kbId} onChange={(event) => setKbId(event.target.value)}>
            {kbs.map((kb) => <option key={kb.id} value={kb.id}>{kb.name}</option>)}
          </select>
        </div>
        <div className="form-row">
          <label className="field grow"><span>问题</span><input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="评测问题" /></label>
          <label className="field grow"><span>预期标题</span><input value={expectedTitle} onChange={(event) => setExpectedTitle(event.target.value)} placeholder="文档标题片段" /></label>
          <button className="btn btn-primary" disabled={busy} onClick={addCase}>添加用例</button>
        </div>
        <div className="table" style={{ marginTop: 12 }}>
          <div className="row row-head"><span>问题</span><span>预期</span><span>结果</span><span /></div>
          {cases.map((item) => {
            const latest = runs[0]?.detail.find((detail) => detail.caseId === item.id)
            return (
              <div className="row" key={item.id}>
                <span>{item.question}</span>
                <span className="muted small">{item.expectedTitle || item.expectedUrl || '—'}</span>
                <span>{latest ? <span className={`badge${latest.hit ? ' ok' : ''}`}>{latest.hit ? '命中' : '未命中'}</span> : '—'}</span>
                <span className="row-actions"><button className="btn btn-ghost btn-danger" onClick={() => removeCase(item)}>删除</button></span>
              </div>
            )
          })}
          {!cases.length ? <p className="empty">还没有评测用例。</p> : null}
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div><h3>运行</h3><p className="muted small">入队异步执行，完成后显示 Hit@K。</p></div>
          <div className="form-row">
            <label className="field" style={{ width: 100 }}><span>TopK</span><input type="number" min={1} max={20} value={k} onChange={(event) => setK(event.target.valueAsNumber)} /></label>
            <button className="btn btn-primary" disabled={busy || !cases.length} onClick={run}>{busy ? '评测中…' : '运行评测'}</button>
          </div>
        </div>
        {recommendation ? (
          <div className="notice" style={{ marginBottom: 12 }}>
            推荐策略 Hit@{recommendation.k} {Math.round(recommendation.hitRate * 100)}% · {JSON.stringify(recommendation.settings)}
            <button className="btn btn-ghost" onClick={applyRecommendation}>应用到 KB</button>
          </div>
        ) : null}
        <div className="table">
          <div className="row row-head"><span>运行</span><span>状态</span><span>Hit@K</span><span /></div>
          {runs.map((item) => (
            <div className="row" key={item.id}>
              <span className="mono small">{item.id.slice(0, 8)}<small className="muted" style={{ display: 'block' }}>{JSON.stringify(item.settings ?? {})}</small></span>
              <span><span className="badge">{item.status} {item.progress}/{item.total}</span></span>
              <span>{Math.round(item.hitRate * 100)}% ({item.hitAtK}/{item.total})</span>
              <span />
            </div>
          ))}
        </div>
      </section>
    </>
  )
}
