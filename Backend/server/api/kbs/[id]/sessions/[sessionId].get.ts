import { requireRouteParam } from '../../../../utils/core/http'
import { defineEventHandler } from 'h3'
import { requireUser } from '../../../../utils/security/auth'
import { appPool } from '../../../../utils/core/db'
import { requireKbRole } from '../../../../utils/knowledge/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const sessionId = requireRouteParam(event, 'sessionId')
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
