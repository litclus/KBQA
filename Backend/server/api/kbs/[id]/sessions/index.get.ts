import { defineEventHandler, getRouterParam } from 'h3'
import { requireUser } from '../../../../utils/security/auth'
import { appPool } from '../../../../utils/core/db'
import { pageMeta, pagination } from '../../../../utils/core/http'
import { requireKbRole } from '../../../../utils/knowledge/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const kbId = getRouterParam(event, 'id')
  if (!kbId) return { sessions: [], pagination: pageMeta(0, 0, 0) }
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  const { limit, offset } = pagination(event)
  const [result, count] = await Promise.all([
    appPool.query(
      `SELECT id, kb_id, title, created_at, updated_at
         FROM chat_sessions
        WHERE kb_id = $1 AND user_id = $2
        ORDER BY updated_at DESC LIMIT $3 OFFSET $4`,
      [kb.id, user.id, limit, offset]
    ),
    appPool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM chat_sessions WHERE kb_id = $1 AND user_id = $2`,
      [kb.id, user.id]
    )
  ])
  return {
    sessions: result.rows.map((row) => ({
      id: row.id,
      kbId: row.kb_id,
      title: row.title,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString()
    })),
    pagination: pageMeta(Number(count.rows[0]?.count ?? 0), limit, offset)
  }
})
