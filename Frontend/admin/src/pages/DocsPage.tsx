import { useEffect, useState } from 'react'
import { api } from '../api'
import { toast } from '../toast'
import { errorMessage, useKbs } from '../useKbs'

type Document = {
  id: string
  title: string
  sourceType: string
  url?: string | null
  status: string
  version: number
  sections: number
  chunks: number
  updatedAt: string
}

type Hit = {
  chunkId: string
  title: string
  path?: string
  content: string
  score: number
  kbId?: string
  kbName?: string
}

export const DocsPage = () => {
  const { kbs } = useKbs()
  const [kbId, setKbId] = useState('')
  const [documents, setDocuments] = useState<Document[]>([])
  const [query, setQuery] = useState('')
  const [cross, setCross] = useState(false)
  const [hits, setHits] = useState<Hit[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!kbId && kbs[0]) setKbId(kbs[0].id)
  }, [kbs, kbId])

  const loadDocuments = async () => {
    if (!kbId) return
    try {
      const result = await api<{ documents: Document[] }>(`/kbs/${kbId}/documents?limit=50`)
      setDocuments(result.documents)
    } catch (error) {
      toast(errorMessage(error, '加载文档失败'), 'error')
    }
  }

  useEffect(() => {
    void loadDocuments()
  }, [kbId])

  const search = async () => {
    if (!query.trim()) return
    setLoading(true)
    try {
      const result = cross
        ? await api<{ hits: Hit[] }>('/search', {
            method: 'POST',
            body: JSON.stringify({ query: query.trim(), limit: 10 })
          })
        : await api<{ hits: Hit[] }>(`/kbs/${kbId}/search`, {
            method: 'POST',
            body: JSON.stringify({ query: query.trim() })
          })
      setHits(result.hits)
    } catch (error) {
      toast(errorMessage(error, '检索失败'), 'error')
      setHits([])
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <section className="card">
        <div className="card-head">
          <div><h3>文档</h3><p className="muted small">按知识库查看已入库文档、章节和切块数量。</p></div>
          <select className="input" style={{ width: 220 }} value={kbId} onChange={(event) => setKbId(event.target.value)}>
            {kbs.map((kb) => <option key={kb.id} value={kb.id}>{kb.name}</option>)}
          </select>
        </div>
        <div className="table">
          <div className="row row-head"><span>文档</span><span>状态</span><span>章节 / 切块</span><span>版本</span></div>
          {documents.map((doc) => (
            <div className="row" key={doc.id}>
              <span>{doc.title}{doc.url ? <small className="muted" style={{ display: 'block' }}>{doc.url}</small> : null}</span>
              <span><span className="badge">{doc.status}</span></span>
              <span>{doc.sections} / {doc.chunks}</span>
              <span>{doc.version}</span>
            </div>
          ))}
          {!documents.length ? <p className="empty">还没有文档。</p> : null}
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div><h3>召回调试</h3><p className="muted small">向量 + BM25 + RRF + 重排结果，不调用生成模型。</p></div>
        </div>
        <div className="form-row">
          <label className="field grow"><span>查询</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="例如：安装步骤是什么？" onKeyDown={(event) => event.key === 'Enter' && search()} /></label>
          <label className="checkline"><input type="checkbox" checked={cross} onChange={(event) => setCross(event.target.checked)} /> 跨全部知识库</label>
          <button className="btn btn-primary" disabled={loading} onClick={search}>{loading ? '检索中…' : '检索'}</button>
        </div>
        <div style={{ marginTop: 14 }}>
          {hits.map((hit, index) => (
            <div key={`${hit.kbId || kbId}:${hit.chunkId}`} className="notice" style={{ marginBottom: 8 }}>
              <strong>[{index + 1}] {hit.title}</strong>
              {hit.kbName ? <span className="badge" style={{ marginLeft: 8 }}>{hit.kbName}</span> : null}
              <span className="badge" style={{ marginLeft: 6 }}>{hit.score.toFixed(4)}</span>
              <p className="muted small" style={{ margin: '6px 0 0' }}>{hit.path}</p>
              <p style={{ margin: '6px 0 0', fontSize: 13 }}>{hit.content.slice(0, 420)}</p>
            </div>
          ))}
          {!hits.length && query ? <p className="empty">没有召回结果。</p> : null}
        </div>
      </section>
    </>
  )
}
