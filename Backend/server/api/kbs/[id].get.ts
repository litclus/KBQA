import { requireRouteParam } from '../../utils/core/http'
import { defineEventHandler } from 'h3'
import { requireUser } from '../../utils/security/auth'
import { getKbForUser } from '../../utils/knowledge/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = requireRouteParam(event, 'id')
  return { kb: await getKbForUser(user, id) }
})
