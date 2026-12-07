import { defineEventHandler, getRouterParam } from 'h3'
import { requireUser } from '../../../../utils/auth'
import { appPool } from '../../../../utils/db'
import { requireKbRole } from '../../../../utils/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const kbId = getRouterParam(event, 'id')
  if (!kbId) throw new Error('missing kb id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  const result = await appPool.query(
    `SELECT u.id, u.username, u.email, m.role
       FROM kb_members m
       JOIN users u ON u.id = m.user_id
      WHERE m.kb_id = $1
      ORDER BY m.role, u.username`,
    [kb.id]
  )
  return {
    members: result.rows.map((row) => ({
      userId: row.id,
      username: row.username,
      email: row.email,
      role: row.role
    }))
  }
})
