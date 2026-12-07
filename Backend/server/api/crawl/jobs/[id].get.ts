import { defineEventHandler, getRouterParam } from 'h3'
import { requireUser } from '../../../utils/auth'
import { mapJob, requireJobAccess } from '../../../utils/crawl'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = getRouterParam(event, 'id')
  if (!id) throw new Error('missing job id')
  return { job: mapJob(await requireJobAccess(user, id)) }
})
