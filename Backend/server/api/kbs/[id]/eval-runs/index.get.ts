import { defineEventHandler, getRouterParam } from 'h3'
import { requireUser } from '../../../../utils/auth'
import { adminQuery } from '../../../../utils/db'
import { requireKbRole } from '../../../../utils/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const kbId = getRouterParam(event, 'id')
  if (!kbId) throw new Error('missing kb id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  const result = await adminQuery(
    `SELECT id, k, total, hit_at_k, detail, created_at
       FROM eval_runs WHERE kb_id = $1 ORDER BY created_at DESC LIMIT 20`,
    [kb.id]
  )
  return {
    runs: result.rows.map((row) => ({
      id: row.id,
      k: row.k,
      total: row.total,
      hitAtK: row.hit_at_k,
      hitRate: row.total ? row.hit_at_k / row.total : 0,
      detail: row.detail,
      createdAt: row.created_at.toISOString()
    }))
  }
})
