import { requireRouteParam } from '../../../../utils/http'
import { defineEventHandler } from 'h3'
import { assertSameOrigin, requireUser } from '../../../../utils/auth'
import { appPool } from '../../../../utils/db'
import { requireKbRole } from '../../../../utils/kb'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const sessionId = requireRouteParam(event, 'sessionId')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  await appPool.query(`DELETE FROM chat_sessions WHERE id = $1 AND kb_id = $2 AND user_id = $3`, [
    sessionId,
    kb.id,
    user.id
  ])
  return { ok: true }
})
