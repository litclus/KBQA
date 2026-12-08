import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common'
import { withKb } from '../../../server/utils/core/db'
import { requireKbRole } from '../../../server/utils/knowledge/kb'
import type { UserRow } from '../../../server/utils/security/auth'
import { SessionGuard, CurrentUser } from '../../common/auth'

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

type DocRow = {
  id: string
  title: string
  source_url: string | null
  updated_at: Date
}

type SectionRow = {
  id: string
  document_id: string
  heading: string
  path: string
  summary: string
  entities: string[]
  keywords: string[]
  section_type: string
  ord: number
}

const clamp = (value: unknown, fallback: number, min: number, max: number) => {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(parsed)))
}

const cleanLabel = (value: string) => value.replace(/\s+/g, ' ').trim()
const short = (value: string, length: number) =>
  value.length > length ? `${value.slice(0, length - 1)}…` : value

const isUsefulEntity = (value: string) => {
  const name = cleanLabel(value)
  if (name.length < 2 || name.length > 40) return false
  if (/^https?:\/\//i.test(name) || /^[\d\s.,%/()-]+$/.test(name)) return false
  return true
}

@Controller('kbs')
@UseGuards(SessionGuard)
export class GraphController {
  @Get(':id/graph')
  async graph(
    @CurrentUser() user: UserRow,
    @Param('id') kbId: string,
    @Query() query: Record<string, unknown>
  ) {
    const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
    const docLimit = clamp(query.docs, 40, 1, 100)
    const sectionLimit = clamp(query.sections, 120, 1, 400)
    const entityLimit = clamp(query.entities, 120, 0, 300)
    const includeKeywords = query.keywords !== 'false'

    const data = await withKb(
      { schemaName: kb.schemaName, roleName: kb.roleName },
      async (client) => {
        const totals = await client.query<{
          documents: string
          sections: string
          entities: string
        }>(
          `SELECT
             (SELECT count(*)::text FROM documents) AS documents,
             (SELECT count(*)::text FROM sections) AS sections,
             (SELECT count(DISTINCT lower(entity))::text FROM sections, unnest(entities) AS entity) AS entities`
        )
        const docs = await client.query<DocRow>(
          `SELECT id, title, source_url, updated_at
             FROM documents
            WHERE status = 'active'
            ORDER BY updated_at DESC
            LIMIT $1`,
          [docLimit]
        )
        if (!docs.rowCount) return { docs: [], sections: [], totals: totals.rows[0]! }
        const docIds = docs.rows.map((doc) => doc.id)
        const sections = await client.query<SectionRow>(
          `SELECT id, document_id, heading, path, summary, entities, keywords, section_type, ord
             FROM sections
            WHERE document_id = ANY($1::uuid[])
            ORDER BY document_id, ord
            LIMIT $2`,
          [docIds, sectionLimit]
        )
        return { docs: docs.rows, sections: sections.rows, totals: totals.rows[0]! }
      }
    )

    const nodes: GraphNode[] = []
    const edges: GraphEdge[] = []
    const degree = new Map<string, number>()
    const bump = (id: string, amount = 1) =>
      degree.set(id, (degree.get(id) ?? 0) + amount)

    for (const doc of data.docs) {
      const id = `doc:${doc.id}`
      nodes.push({
        id,
        type: 'document',
        label: short(cleanLabel(doc.title) || '未命名文档', 52),
        sublabel: doc.source_url ?? undefined,
        weight: 1
      })
    }

    const includedEntities = new Set<string>()
    const entityCounts = new Map<string, { label: string; count: number }>()
    for (const section of data.sections) {
      const names = [
        ...section.entities,
        ...(includeKeywords && section.entities.length === 0 ? section.keywords : [])
      ]
        .map(cleanLabel)
        .filter((name) => name && isUsefulEntity(name))
      for (const name of new Set(names)) {
        const key = name.toLowerCase()
        const current = entityCounts.get(key)
        entityCounts.set(key, { label: current?.label ?? name, count: (current?.count ?? 0) + 1 })
      }
    }
    const rankedEntities = [...entityCounts.entries()]
      .sort((a, b) => b[1].count - a[1].count || a[1].label.localeCompare(b[1].label))
      .slice(0, entityLimit)
    for (const [key, entity] of rankedEntities) {
      includedEntities.add(key)
      nodes.push({
        id: `entity:${key}`,
        type: 'entity',
        label: short(entity.label, 32),
        sublabel: `${entity.count} 个章节提及`,
        weight: entity.count
      })
    }

    for (const section of data.sections) {
      const id = `section:${section.id}`
      const label = cleanLabel(section.heading || section.path || `章节 ${section.ord + 1}`)
      nodes.push({
        id,
        type: 'section',
        label: short(label || '未命名章节', 48),
        sublabel: section.summary ? short(cleanLabel(section.summary), 84) : section.section_type,
        weight: 1
      })
      const docId = `doc:${section.document_id}`
      edges.push({ source: docId, target: id, type: 'contains', weight: 1 })
      bump(docId)
      bump(id)

      const names = [
        ...section.entities,
        ...(includeKeywords && section.entities.length === 0 ? section.keywords : [])
      ]
        .map(cleanLabel)
        .filter((name) => name && isUsefulEntity(name))
      const sectionEntities = [...new Set(names)]
        .map((name) => name.toLowerCase())
        .filter((key) => includedEntities.has(key))
        .slice(0, 8)
      for (const key of sectionEntities) {
        edges.push({ source: id, target: `entity:${key}`, type: 'mentions', weight: 1 })
        bump(id)
        bump(`entity:${key}`)
      }
      for (let i = 0; i < sectionEntities.length; i += 1) {
        for (let j = i + 1; j < sectionEntities.length; j += 1) {
          const a = `entity:${sectionEntities[i]}`
          const b = `entity:${sectionEntities[j]}`
          const [source, target] = a < b ? [a, b] : [b, a]
          const existing = edges.find(
            (edge) => edge.type === 'related' && edge.source === source && edge.target === target
          )
          if (existing) existing.weight += 1
          else edges.push({ source, target, type: 'related', weight: 1 })
        }
      }
    }

    for (const node of nodes) node.weight = Math.max(1, degree.get(node.id) ?? node.weight)
    return {
      nodes,
      edges,
      stats: {
        documents: Number(data.totals.documents),
        sections: Number(data.totals.sections),
        entities: Number(data.totals.entities),
        visibleDocuments: data.docs.length,
        visibleSections: data.sections.length,
        visibleEntities: rankedEntities.length,
        edges: edges.length
      }
    }
  }
}
