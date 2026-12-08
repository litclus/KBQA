import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum
} from 'd3-force'

export type GraphNodeType = 'document' | 'section' | 'entity'

export type GraphNode = {
  id: string
  label: string
  type: GraphNodeType
  sublabel?: string
  weight: number
}

export type GraphEdge = {
  source: string
  target: string
  type: 'contains' | 'mentions' | 'related'
  weight: number
}

type SimController = {
  alphaTarget: (value: number) => SimController
  restart: () => SimController
  stop: () => void
}

type SimNode = GraphNode & SimulationNodeDatum
type SimLink = Omit<GraphEdge, 'source' | 'target'> &
  SimulationLinkDatum<SimNode> & { source: SimNode; target: SimNode }

const COLORS: Record<GraphNodeType, string> = {
  document: 'var(--dsw-alias-brand-primary, #4f6ef7)',
  section: 'var(--dsw-alias-state-success-primary, #22c55e)',
  entity: 'var(--dsw-alias-state-warning-primary, #f59e0b)'
}

const radius = (node: SimNode) =>
  Math.min(14, (node.type === 'document' ? 8 : node.type === 'section' ? 5.5 : 5) + Math.sqrt(node.weight) * 1.2)

type Props = {
  nodes: GraphNode[]
  edges: GraphEdge[]
  selectedId?: string
  query?: string
  onSelect: (id: string) => void
}

/** Force-directed SVG graph. Keeps the simulation in a ref so dragging stays 1:1. */
export const GraphCanvas = ({ nodes, edges, selectedId, query, onSelect }: Props) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const simRef = useRef<SimController | null>(null)
  const nodesRef = useRef<SimNode[]>([])
  const linksRef = useRef<SimLink[]>([])
  const dragRef = useRef<{ node: SimNode } | null>(null)
  const panRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null)
  const [size, setSize] = useState({ width: 900, height: 560 })
  const [transform, setTransform] = useState({ x: 0, y: 0, k: 1 })
  const [, render] = useReducer((value: number) => value + 1, 0)

  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) setSize({ width: Math.max(320, rect.width), height: Math.max(360, rect.height) })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    simRef.current?.stop()
    const simNodes: SimNode[] = nodes.map((node) => ({ ...node }))
    const byId = new Map(simNodes.map((node) => [node.id, node]))
    const simLinks: SimLink[] = edges
      .map((edge) => {
        const source = byId.get(edge.source)
        const target = byId.get(edge.target)
        return source && target ? ({ ...edge, source, target } as SimLink) : null
      })
      .filter((edge): edge is SimLink => edge !== null)

    nodesRef.current = simNodes
    linksRef.current = simLinks
    const simulation = forceSimulation<SimNode>(simNodes)
      .force(
        'link',
        forceLink<SimNode, SimLink>(simLinks)
          .id((node) => node.id)
          .distance((link) => (link.type === 'related' ? 58 : link.type === 'mentions' ? 92 : 70))
          .strength((link) => (link.type === 'contains' ? 0.7 : 0.35))
      )
      .force('charge', forceManyBody<SimNode>().strength((node) => (node.type === 'document' ? -260 : -130)))
      .force('center', forceCenter(size.width / 2, size.height / 2))
      .force('collide', forceCollide<SimNode>().radius((node) => radius(node) + 5))
      .alphaDecay(0.026)
      .on('tick', () => render())
    simRef.current = simulation
    return () => {
      simulation.stop()
    }
  }, [nodes, edges, size.width, size.height])

  useEffect(() => {
    setTransform({ x: 0, y: 0, k: 1 })
  }, [nodes])

  const selected = useMemo(() => nodes.find((node) => node.id === selectedId), [nodes, selectedId])
  const lowered = query?.trim().toLowerCase() ?? ''

  const zoomAt = (clientX: number, clientY: number, delta: number) => {
    const svg = svgRef.current
    if (!svg) return
    const rect = svg.getBoundingClientRect()
    const x = clientX - rect.left
    const y = clientY - rect.top
    setTransform((current) => {
      const nextK = Math.max(0.25, Math.min(3.5, current.k * (delta > 0 ? 0.9 : 1.1)))
      const ratio = nextK / current.k
      return {
        k: nextK,
        x: x - (x - current.x) * ratio,
        y: y - (y - current.y) * ratio
      }
    })
  }

  const toGraph = (clientX: number, clientY: number) => {
    const svg = svgRef.current
    if (!svg) return { x: 0, y: 0 }
    const rect = svg.getBoundingClientRect()
    return {
      x: (clientX - rect.left - transform.x) / transform.k,
      y: (clientY - rect.top - transform.y) / transform.k
    }
  }

  return (
    <div className="graph-canvas" ref={containerRef}>
      <svg
        ref={svgRef}
        width="100%"
        height="100%"
        viewBox={`0 0 ${size.width} ${size.height}`}
        onWheel={(event) => {
          event.preventDefault()
          zoomAt(event.clientX, event.clientY, event.deltaY)
        }}
        onPointerDown={(event) => {
          if (event.button !== 0 || event.target !== event.currentTarget) return
          panRef.current = {
            x: event.clientX,
            y: event.clientY,
            tx: transform.x,
            ty: transform.y
          }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          if (dragRef.current) {
            const point = toGraph(event.clientX, event.clientY)
            dragRef.current.node.fx = point.x
            dragRef.current.node.fy = point.y
            simRef.current?.alphaTarget(0.18).restart()
            return
          }
          if (!panRef.current) return
          setTransform((current) => ({
            ...current,
            x: panRef.current!.tx + event.clientX - panRef.current!.x,
            y: panRef.current!.ty + event.clientY - panRef.current!.y
          }))
        }}
        onPointerUp={() => {
          if (dragRef.current) {
            dragRef.current.node.fx = null
            dragRef.current.node.fy = null
            simRef.current?.alphaTarget(0)
            dragRef.current = null
          }
          panRef.current = null
        }}
        onPointerLeave={() => {
          if (dragRef.current) {
            dragRef.current.node.fx = null
            dragRef.current.node.fy = null
            simRef.current?.alphaTarget(0)
            dragRef.current = null
          }
          panRef.current = null
        }}
      >
        <g transform={`translate(${transform.x} ${transform.y}) scale(${transform.k})`}>
          {linksRef.current.map((link, index) => {
            const source = link.source as SimNode
            const target = link.target as SimNode
            if (source.x === undefined || target.x === undefined) return null
            const active =
              selectedId !== undefined &&
              (source.id === selectedId || target.id === selectedId)
            return (
              <line
                key={`${link.type}-${index}`}
                x1={source.x}
                y1={source.y}
                x2={target.x}
                y2={target.y}
                stroke={active ? COLORS[source.type] : 'var(--dsw-alias-border-l2, #d8dbe2)'}
                strokeOpacity={active ? 0.85 : link.type === 'related' ? 0.22 : 0.4}
                strokeWidth={active ? 1.8 : link.type === 'related' ? 0.8 : 1}
              />
            )
          })}
          {nodesRef.current.map((node) => {
            if (node.x === undefined || node.y === undefined) return null
            const isSelected = node.id === selectedId
            const isMatch = lowered.length > 0 && node.label.toLowerCase().includes(lowered)
            const dim = lowered.length > 0 && !isMatch
            const size = radius(node)
            return (
              <g
                key={node.id}
                transform={`translate(${node.x} ${node.y})`}
                opacity={dim ? 0.25 : 1}
                style={{ cursor: 'pointer' }}
                onPointerDown={(event) => {
                  event.stopPropagation()
                  dragRef.current = { node }
                  simRef.current?.alphaTarget(0.18).restart()
                  event.currentTarget.setPointerCapture(event.pointerId)
                }}
                onPointerUp={(event) => {
                  event.stopPropagation()
                  if (dragRef.current) {
                    dragRef.current.node.fx = null
                    dragRef.current.node.fy = null
                    simRef.current?.alphaTarget(0)
                    dragRef.current = null
                  }
                  onSelect(node.id)
                }}
                onClick={(event) => {
                  event.stopPropagation()
                  onSelect(node.id)
                }}
              >
                {isSelected || isMatch ? (
                  <circle r={size + 5} fill={COLORS[node.type]} fillOpacity={0.18} />
                ) : null}
                <circle
                  r={size}
                  fill={COLORS[node.type]}
                  stroke={isSelected ? COLORS[node.type] : 'var(--dsw-alias-bg-layer-2, #fff)'}
                  strokeWidth={isSelected ? 3 : 1.5}
                />
                {node.type === 'document' ? (
                  <text
                    y={size + 13}
                    textAnchor="middle"
                    fontSize={11}
                    fill="var(--dsw-alias-label-primary, #202124)"
                    stroke="var(--dsw-alias-bg-layer-2, #fff)"
                    strokeWidth={3}
                    paintOrder="stroke"
                    pointerEvents="none"
                  >
                    {node.label}
                  </text>
                ) : transform.k > 0.9 || isSelected || isMatch ? (
                  <text
                    y={size + 12}
                    textAnchor="middle"
                    fontSize={10}
                    fill="var(--dsw-alias-label-secondary, #5f6368)"
                    stroke="var(--dsw-alias-bg-layer-2, #fff)"
                    strokeWidth={3}
                    paintOrder="stroke"
                    pointerEvents="none"
                  >
                    {node.label}
                  </text>
                ) : null}
              </g>
            )
          })}
        </g>
      </svg>
      {selected ? (
        <div className="graph-canvas-hint">
          已选择：{selected.label} · 拖拽节点可调整布局，滚轮缩放
        </div>
      ) : null}
    </div>
  )
}
