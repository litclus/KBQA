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
    `SELECT id, kb_id, title, created_at, updated_at
       FROM chat_sessions
      WHERE kb_id = $1 AND user_id = $2
      ORDER BY updated_at DESC LIMIT 50`,
    [kb.id, user.id]
  )
  return {
    sessions: result.rows.map((row) => ({
      id: row.id,
      kbId: row.kb_id,
      title: row.title,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString()
    }))
  }
})
