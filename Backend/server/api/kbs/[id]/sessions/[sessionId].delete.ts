import { defineEventHandler, getRouterParam } from 'h3'
import { assertSameOrigin, requireUser } from '../../../../utils/auth'
import { appPool } from '../../../../utils/db'
import { requireKbRole } from '../../../../utils/kb'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = getRouterParam(event, 'id')
  const sessionId = getRouterParam(event, 'sessionId')
  if (!kbId || !sessionId) throw new Error('missing id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  await appPool.query(`DELETE FROM chat_sessions WHERE id = $1 AND kb_id = $2 AND user_id = $3`, [
    sessionId,
    kb.id,
    user.id
  ])
  return { ok: true }
})
