import { defineEventHandler, getRouterParam } from 'h3'
import { assertSameOrigin, requireUser } from '../../utils/auth'
import { dropKb, requireKbRole } from '../../utils/kb'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const id = getRouterParam(event, 'id')
  if (!id) throw new Error('missing kb id')
  await requireKbRole(user, id, ['owner'])
  await dropKb(id)
  return { ok: true }
})
