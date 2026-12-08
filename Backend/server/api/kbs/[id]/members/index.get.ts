import { defineEventHandler } from 'h3'
import { requireUser } from '../../../../utils/security/auth'
import { appPool } from '../../../../utils/core/db'
import { pageMeta, pagination, requireRouteParam } from '../../../../utils/core/http'
import { requireKbRole } from '../../../../utils/knowledge/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  const { limit, offset } = pagination(event)
  const [result, count] = await Promise.all([
    appPool.query(
      `SELECT u.id, u.username, u.email, m.role
         FROM kb_members m
         JOIN users u ON u.id = m.user_id
        WHERE m.kb_id = $1
        ORDER BY m.role, u.username
        LIMIT $2 OFFSET $3`,
      [kb.id, limit, offset]
    ),
    appPool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM kb_members WHERE kb_id = $1`,
      [kb.id]
    )
  ])
  return {
    members: result.rows.map((row) => ({
      userId: row.id,
      username: row.username,
      email: row.email,
      role: row.role
    })),
    pagination: pageMeta(Number(count.rows[0]?.count ?? 0), limit, offset)
  }
})
