import { defineEventHandler, getQuery } from 'h3'
import { requireUser } from '../../../../utils/security/auth'
import { adminQuery } from '../../../../utils/core/db'
import { compareEvalDetails, type EvalDetailItem } from '../../../../utils/knowledge/eval'
import { apiError, requireRouteParam } from '../../../../utils/core/http'
import { requireKbRole } from '../../../../utils/knowledge/kb'

interface RunRow {
  id: string
  k: number
  status: string
  detail: EvalDetailItem[]
  settings: Record<string, unknown>
  created_at: Date
}

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])

  const query = getQuery(event)
  const baseId = typeof query.base === 'string' ? query.base : ''
  const targetId = typeof query.target === 'string' ? query.target : ''
  if (!baseId || !targetId) {
    apiError('VALIDATION_FAILED', '需要 base 和 target 两个评测 ID', 400)
  }
  if (baseId === targetId) {
    apiError('VALIDATION_FAILED', 'base 和 target 不能相同', 400)
  }

  const result = await adminQuery<RunRow>(
    `SELECT id, k, status, detail, settings, created_at
       FROM eval_runs
      WHERE kb_id = $1 AND id = ANY($2::uuid[])`,
    [kb.id, [baseId, targetId]]
  )
  const byId = new Map(result.rows.map((row) => [row.id, row]))
  const base = byId.get(baseId)
  const target = byId.get(targetId)
  if (!base || !target) apiError('NOT_FOUND', '评测运行不存在', 404)
  if (base.status !== 'done' || target.status !== 'done') {
    apiError('CONFLICT', '只能对比已完成的评测', 409)
  }

  const comparison = compareEvalDetails(base.detail ?? [], target.detail ?? [])
  return {
    comparison: {
      ...comparison,
      base: {
        ...comparison.base,
        id: base.id,
        k: base.k,
        settings: base.settings ?? {},
        createdAt: base.created_at.toISOString()
      },
      target: {
        ...comparison.target,
        id: target.id,
        k: target.k,
        settings: target.settings ?? {},
        createdAt: target.created_at.toISOString()
      }
    }
  }
})
