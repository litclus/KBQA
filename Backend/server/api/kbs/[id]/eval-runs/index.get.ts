import { defineEventHandler, getRouterParam } from 'h3'
import { requireUser } from '../../../../utils/security/auth'
import { adminQuery } from '../../../../utils/core/db'
import { paginated, pagination } from '../../../../utils/core/http'
import { requireKbRole } from '../../../../utils/knowledge/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const kbId = getRouterParam(event, 'id')
  if (!kbId) return { runs: [], pagination: { total: 0, limit: 0, offset: 0, hasMore: false } }
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  const { limit, offset } = pagination(event)
  const [runs, count] = await Promise.all([
    adminQuery(
      `SELECT id, k, total, hit_at_k, progress, status, error, detail, settings, created_at
         FROM eval_runs WHERE kb_id = $1
        ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
      [kb.id, limit, offset]
    ),
    adminQuery<{ count: string }>(`SELECT count(*)::text AS count FROM eval_runs WHERE kb_id = $1`, [
      kb.id
    ])
  ])
  const items = runs.rows.map((row) => ({
    id: row.id,
    k: row.k,
    total: row.total,
    progress: row.progress,
    hitAtK: row.hit_at_k,
    hitRate: row.total ? row.hit_at_k / row.total : 0,
    status: row.status,
    error: row.error,
    settings: row.settings ?? {},
    detail: row.detail,
    createdAt: row.created_at.toISOString()
  }))
  return {
    runs: items,
    pagination: paginated(items, Number(count.rows[0]?.count ?? 0), limit, offset).pagination
  }
})
