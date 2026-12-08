import { defineEventHandler, getRouterParam } from 'h3'
import { requireUser } from '../../../../utils/security/auth'
import { adminQuery } from '../../../../utils/core/db'
import { apiError } from '../../../../utils/core/http'
import { requireKbRole } from '../../../../utils/knowledge/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const kbId = getRouterParam(event, 'id')
  const runId = getRouterParam(event, 'runId')
  if (!kbId || !runId) apiError('VALIDATION_FAILED', '缺少评测 ID', 400)
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  const result = await adminQuery(
    `SELECT id, k, total, hit_at_k, progress, status, error, detail, settings, created_at
       FROM eval_runs WHERE id = $1 AND kb_id = $2`,
    [runId, kb.id]
  )
  const row = result.rows[0]
  if (!row) apiError('NOT_FOUND', '评测不存在', 404)
  return {
    run: {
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
    }
  }
})
