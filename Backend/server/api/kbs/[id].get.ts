import { requireRouteParam } from '../../utils/http'
import { defineEventHandler } from 'h3'
import { requireUser } from '../../utils/auth'
import { getKbForUser } from '../../utils/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = requireRouteParam(event, 'id')
  return { kb: await getKbForUser(user, id) }
})
