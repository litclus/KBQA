import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { Select } from '../Select'
import { toast } from '../toast'
import { errorMessage, useKbs } from '../useKbs'
import { GraphCanvas, type GraphEdge, type GraphNode } from '../graph/GraphCanvas'

type GraphResponse = {
  nodes: GraphNode[]
  edges: GraphEdge[]
  stats: {
    documents: number
    sections: number
    entities: number
    visibleDocuments: number
    visibleSections: number
    visibleEntities: number
    edges: number
  }
}

const TYPE_LABEL: Record<GraphNode['type'], string> = {
  document: '文档',
  section: '章节',
  entity: '实体'
}

export const GraphPage = () => {
  const { kbs } = useKbs()
  const [kbId, setKbId] = useState('')
  const [data, setData] = useState<GraphResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [showSections, setShowSections] = useState(true)
  const [showEntities, setShowEntities] = useState(true)
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string>()
  const [layoutKey, setLayoutKey] = useState(0)

  useEffect(() => {
    if (!kbId && kbs[0]) {
      const fromUrl = new URLSearchParams(window.location.search).get('kb')
      setKbId(kbs.some((kb) => kb.id === fromUrl) ? fromUrl! : kbs[0].id)
    }
  }, [kbs, kbId])

  useEffect(() => {
    if (!kbId) return
    let cancelled = false
    setLoading(true)
    setSelectedId(undefined)
    api<GraphResponse>(`/kbs/${kbId}/graph?docs=60&sections=240&entities=180`)
      .then((result) => {
        if (!cancelled) setData(result)
      })
      .catch((error) => {
        if (!cancelled) {
          toast(errorMessage(error, '加载知识图谱失败'), 'error')
          setData(null)
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [kbId])

  const visible = useMemo(() => {
    if (!data) return { nodes: [] as GraphNode[], edges: [] as GraphEdge[] }
    const allowed = data.nodes.filter(
      (node) =>
        node.type === 'document' ||
        (node.type === 'section' && showSections) ||
        (node.type === 'entity' && showEntities)
    )
    const lowered = query.trim().toLowerCase()
    if (!lowered) return { nodes: allowed, edges: data.edges }
    const byId = new Map(allowed.map((node) => [node.id, node]))
    const matched = new Set(
      allowed.filter((node) => node.label.toLowerCase().includes(lowered)).map((node) => node.id)
    )
    for (const edge of data.edges) {
      if (matched.has(edge.source) && byId.has(edge.target)) matched.add(edge.target)
      if (matched.has(edge.target) && byId.has(edge.source)) matched.add(edge.source)
    }
    const nodes = allowed.filter((node) => matched.has(node.id))
    const visibleIds = new Set(nodes.map((node) => node.id))
    return {
      nodes,
      edges: data.edges.filter(
        (edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target)
      )
    }
  }, [data, showSections, showEntities, query])

  const selected = data?.nodes.find((node) => node.id === selectedId)
  const connections = useMemo(() => {
    if (!data || !selectedId) return []
    const byId = new Map(data.nodes.map((node) => [node.id, node]))
    return data.edges
      .filter((edge) => edge.source === selectedId || edge.target === selectedId)
      .map((edge) => {
        const otherId = edge.source === selectedId ? edge.target : edge.source
        return { edge, node: byId.get(otherId) }
      })
      .filter((item): item is { edge: GraphEdge; node: GraphNode } => item.node !== undefined)
      .sort((a, b) => b.edge.weight - a.edge.weight)
      .slice(0, 30)
  }, [data, selectedId])

  return (
    <>
      <section className="card">
        <div className="card-head">
          <div>
            <h3>知识图谱 / 关系网络</h3>
            <p className="muted small">
              文档、章节和实体来自知识库的分析结果；黄色为实体，绿色为章节，蓝色为文档。
            </p>
          </div>
          <Select
            value={kbId}
            options={kbs.map((kb) => ({ value: kb.id, label: kb.name }))}
            onChange={setKbId}
            ariaLabel="知识库"
          />
        </div>
        <div className="form-row graph-controls">
          <label className="field grow">
            <span>搜索节点</span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="输入实体、章节或文档名称"
            />
          </label>
          <label className="checkline">
            <input
              type="checkbox"
              checked={showSections}
              onChange={(event) => setShowSections(event.target.checked)}
            />
            显示章节
          </label>
          <label className="checkline">
            <input
              type="checkbox"
              checked={showEntities}
              onChange={(event) => setShowEntities(event.target.checked)}
            />
            显示实体
          </label>
          <button className="btn" onClick={() => setLayoutKey((value) => value + 1)}>
            重新布局
          </button>
        </div>
        {data ? (
          <div className="graph-stats">
            <span><strong>{data.stats.documents}</strong> 文档</span>
            <span><strong>{data.stats.sections}</strong> 章节</span>
            <span><strong>{data.stats.entities}</strong> 实体</span>
            <span><strong>{visible.nodes.length}</strong> 当前节点</span>
            <span><strong>{visible.edges.length}</strong> 当前关系</span>
            {query.trim() ? <span className="badge">搜索：{query.trim()}</span> : null}
          </div>
        ) : null}
      </section>

      <section className="card graph-card">
        {loading ? <p className="empty">正在加载知识图谱…</p> : null}
        {!loading && !data ? <p className="empty">还没有可展示的知识图谱。</p> : null}
        {!loading && data && visible.nodes.length === 0 ? (
          <p className="empty">当前筛选条件下没有节点。</p>
        ) : null}
        {!loading && data && visible.nodes.length > 0 ? (
          <div className="graph-layout">
            <div className="graph-stage">
              <GraphCanvas
                key={layoutKey}
                nodes={visible.nodes}
                edges={visible.edges}
                selectedId={selectedId}
                query={query}
                onSelect={setSelectedId}
              />
              <div className="graph-legend">
                {(['document', 'section', 'entity'] as const).map((type) => (
                  <span key={type}>
                    <i className={`graph-dot ${type}`} />
                    {TYPE_LABEL[type]}
                  </span>
                ))}
              </div>
            </div>
            <aside className="graph-detail">
              {selected ? (
                <>
                  <span className={`badge graph-type ${selected.type}`}>{TYPE_LABEL[selected.type]}</span>
                  <h4>{selected.label}</h4>
                  {selected.sublabel ? <p className="muted small">{selected.sublabel}</p> : null}
                  <p className="muted small">连接 {connections.length} 个节点</p>
                  <div className="graph-connections">
                    {connections.map(({ edge, node }) => (
                      <button
                        key={`${edge.type}-${node.id}`}
                        className="graph-connection"
                        onClick={() => setSelectedId(node.id)}
                      >
                        <span>{node.label}</span>
                        <small>{TYPE_LABEL[node.type]} · {edge.type}</small>
                      </button>
                    ))}
                    {connections.length === 0 ? <p className="empty">没有直接关联。</p> : null}
                  </div>
                </>
              ) : (
                <>
                  <h4>关系网络</h4>
                  <p className="muted small">
                    点击节点查看关联。滚轮缩放，拖拽空白处平移，拖拽节点调整位置。
                  </p>
                </>
              )}
            </aside>
          </div>
        ) : null}
      </section>
    </>
  )
}
