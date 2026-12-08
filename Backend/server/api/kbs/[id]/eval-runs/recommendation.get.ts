import { defineEventHandler } from 'h3'
import { requireUser } from '../../../../utils/security/auth'
import { adminQuery } from '../../../../utils/core/db'
import { requireRouteParam } from '../../../../utils/core/http'
import { requireKbRole } from '../../../../utils/knowledge/kb'

interface RunRow {
  id: string
  k: number
  total: number
  hit_at_k: number
  settings: Record<string, unknown>
  created_at: Date
}

function score(row: RunRow): number {
  return row.total ? row.hit_at_k / row.total : 0
}

function tieBreak(row: RunRow): number {
  const topK = Number(row.settings.topK ?? 30)
  const candidates = Number(row.settings.candidateLimit ?? 100)
  return topK * 1000 + candidates
}

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])

  const result = await adminQuery<RunRow>(
    `SELECT id, k, total, hit_at_k, settings, created_at
       FROM eval_runs
      WHERE kb_id = $1
        AND status = 'done'
        AND total > 0
        AND settings <> '{}'::jsonb
        AND created_at > now() - interval '7 days'
      ORDER BY created_at DESC
      LIMIT 200`,
    [kb.id]
  )
  if (!result.rows.length) return { recommendation: null }

  const best = [...result.rows].sort(
    (a, b) => score(b) - score(a) || tieBreak(a) - tieBreak(b)
  )[0]!
  return {
    recommendation: {
      runId: best.id,
      k: best.k,
      total: best.total,
      hitAtK: best.hit_at_k,
      hitRate: score(best),
      settings: best.settings,
      createdAt: best.created_at.toISOString()
    }
  }
})
