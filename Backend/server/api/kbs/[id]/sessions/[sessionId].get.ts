import { defineEventHandler, getRouterParam } from 'h3'
import { requireUser } from '../../../../utils/auth'
import { appPool } from '../../../../utils/db'
import { requireKbRole } from '../../../../utils/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const kbId = getRouterParam(event, 'id')
  const sessionId = getRouterParam(event, 'sessionId')
  if (!kbId || !sessionId) throw new Error('missing id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])

  const session = await appPool.query(
    `SELECT id FROM chat_sessions WHERE id = $1 AND kb_id = $2 AND user_id = $3`,
    [sessionId, kb.id, user.id]
  )
  if (!session.rowCount) return { messages: [] }

  const result = await appPool.query(
    `SELECT id, role, content, sources, created_at
       FROM chat_messages
      WHERE session_id = $1
      ORDER BY created_at ASC`,
    [sessionId]
  )
  return {
    messages: result.rows.map((row) => ({
      id: row.id,
      sessionId,
      role: row.role,
      content: row.content,
      sources: row.sources,
      createdAt: row.created_at.toISOString()
    }))
  }
})
