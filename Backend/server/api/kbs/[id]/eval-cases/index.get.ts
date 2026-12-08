import { defineEventHandler, getRouterParam } from 'h3'
import { requireUser } from '../../../../utils/security/auth'
import { adminQuery } from '../../../../utils/core/db'
import { pageMeta, pagination } from '../../../../utils/core/http'
import { requireKbRole } from '../../../../utils/knowledge/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const kbId = getRouterParam(event, 'id')
  if (!kbId) return { cases: [], pagination: pageMeta(0, 0, 0) }
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  const { limit, offset } = pagination(event)
  const [result, count] = await Promise.all([
    adminQuery(
      `SELECT id, question, expected_url, expected_title, created_at
         FROM eval_cases WHERE kb_id = $1
        ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
      [kb.id, limit, offset]
    ),
    adminQuery<{ count: string }>(`SELECT count(*)::text AS count FROM eval_cases WHERE kb_id = $1`, [
      kb.id
    ])
  ])
  return {
    cases: result.rows.map((row) => ({
      id: row.id,
      question: row.question,
      expectedUrl: row.expected_url,
      expectedTitle: row.expected_title,
      createdAt: row.created_at.toISOString()
    })),
    pagination: pageMeta(Number(count.rows[0]?.count ?? 0), limit, offset)
  }
})
