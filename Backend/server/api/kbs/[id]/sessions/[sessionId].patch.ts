import { defineEventHandler, readBody } from 'h3'
import { z } from 'zod'
import { requireUser } from '../../../../utils/security/auth'
import { appPool } from '../../../../utils/core/db'
import { apiError, requireRouteParam } from '../../../../utils/core/http'
import { requireKbRole } from '../../../../utils/knowledge/kb'
import { parseInput } from '../../../../utils/core/validate'

const inputSchema = z.object({ title: z.string().min(1).max(80) })

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const sessionId = requireRouteParam(event, 'sessionId')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  const input = parseInput(inputSchema, await readBody(event))
  const result = await appPool.query(
    `UPDATE chat_sessions SET title = $4, updated_at = now()
      WHERE id = $1 AND kb_id = $2 AND user_id = $3
      RETURNING id, title`,
    [sessionId, kb.id, user.id, input.title.trim()]
  )
  if (!result.rowCount) apiError('NOT_FOUND', '会话不存在', 404)
  return { session: { id: sessionId, title: result.rows[0].title } }
})
