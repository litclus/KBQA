import { requireRouteParam } from '../../utils/core/http'
import { defineEventHandler } from 'h3'
import { audit } from '../../utils/ops/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../utils/security/auth'
import { dropKb, requireKbRole } from '../../utils/knowledge/kb'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const id = requireRouteParam(event, 'id')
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
