import { requireRouteParam } from '../../../utils/http'
import { defineEventHandler } from 'h3'
import { requireUser } from '../../../utils/auth'
import { mapJob, requireJobAccess } from '../../../utils/crawl'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = requireRouteParam(event, 'id')
  return { job: mapJob(await requireJobAccess(user, id)) }
})
