import { defineEventHandler, getRouterParam } from 'h3'
import { audit } from '../../utils/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../utils/auth'
import { dropKb, requireKbRole } from '../../utils/kb'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const id = getRouterParam(event, 'id')
  if (!id) throw new Error('missing kb id')
  const kb = await requireKbRole(user, id, ['owner'])
  await audit({
    userId: user.id,
    kbId: kb.id,
    action: 'kb.delete',
    detail: { name: kb.name, schema: kb.schemaName },
    ip: clientIp(event)
  })
  await dropKb(id)
  return { ok: true }
})
