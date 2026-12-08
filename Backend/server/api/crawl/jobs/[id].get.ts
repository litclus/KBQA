import { requireRouteParam } from '../../../utils/core/http'
import { defineEventHandler } from 'h3'
import { requireUser } from '../../../utils/security/auth'
import { mapJob, requireJobAccess } from '../../../utils/knowledge/crawl'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = requireRouteParam(event, 'id')
  return { job: mapJob(await requireJobAccess(user, id)) }
})
