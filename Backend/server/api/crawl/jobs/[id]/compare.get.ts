import { defineEventHandler, getQuery } from 'h3'
import { requireUser } from '../../../../utils/security/auth'
import { adminQuery } from '../../../../utils/core/db'
import { apiError, requireRouteParam } from '../../../../utils/core/http'
import { requireJobAccess } from '../../../../utils/knowledge/crawl'

interface PageRow {
  url: string
  title: string | null
  status: string
  content_hash: string | null
  metadata: Record<string, unknown>
}

function pageMap(rows: PageRow[]) {
  return new Map(rows.map((row) => [row.url, row]))
}

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const baseId = requireRouteParam(event, 'id')
  const query = getQuery(event)
  const targetId = typeof query.with === 'string' ? query.with : ''
  if (!targetId) apiError('VALIDATION_FAILED', '需要 with 参数指定对比任务', 400)
  if (targetId === baseId) apiError('VALIDATION_FAILED', '不能和自身对比', 400)

  const [baseJob, targetJob] = await Promise.all([
    requireJobAccess(user, baseId),
    requireJobAccess(user, targetId)
  ])
  if (baseJob.kb_id !== targetJob.kb_id) {
    apiError('VALIDATION_FAILED', '只能对比同一知识库下的任务', 400)
  }

  const [basePages, targetPages] = await Promise.all([
    adminQuery<PageRow>(
      `SELECT url, title, status, content_hash, metadata FROM crawl_pages WHERE job_id = $1`,
      [baseId]
    ),
    adminQuery<PageRow>(
      `SELECT url, title, status, content_hash, metadata FROM crawl_pages WHERE job_id = $1`,
      [targetId]
    )
  ])
  const baseMap = pageMap(basePages.rows)
  const targetMap = pageMap(targetPages.rows)
  const urls = [...new Set([...baseMap.keys(), ...targetMap.keys()])].sort()

  let added = 0
  let removed = 0
  let changed = 0
  let unchanged = 0
  const rows = urls.map((url) => {
    const base = baseMap.get(url)
    const target = targetMap.get(url)
    let change: 'added' | 'removed' | 'changed' | 'same'
    if (!base) {
      added += 1
      change = 'added'
    } else if (!target) {
      removed += 1
      change = 'removed'
    } else if (base.content_hash !== target.content_hash) {
      changed += 1
      change = 'changed'
    } else {
      unchanged += 1
      change = 'same'
    }
    return {
      url,
      baseTitle: base?.title ?? null,
      targetTitle: target?.title ?? null,
      baseStatus: base?.status ?? null,
      targetStatus: target?.status ?? null,
      baseDocumentId: (base?.metadata?.documentId as string | undefined) ?? null,
      targetDocumentId: (target?.metadata?.documentId as string | undefined) ?? null,
      change
    }
  })

  const ingested = (rows: PageRow[]) => rows.filter((row) => row.status === 'ingested').length

  return {
    comparison: {
      base: {
        id: baseJob.id,
        status: baseJob.status,
        createdAt: baseJob.created_at.toISOString(),
        pages: basePages.rows.length,
        ingested: ingested(basePages.rows)
      },
      target: {
        id: targetJob.id,
        status: targetJob.status,
        createdAt: targetJob.created_at.toISOString(),
        pages: targetPages.rows.length,
        ingested: ingested(targetPages.rows)
      },
      added,
      removed,
      changed,
      unchanged,
      rows: rows.slice(0, 1000)
    }
  }
})
