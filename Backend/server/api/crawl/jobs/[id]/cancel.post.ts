import { defineEventHandler, getRouterParam } from 'h3'
import { assertSameOrigin, requireUser } from '../../../../utils/auth'
import { cancelJob, requireJobAccess } from '../../../../utils/crawl'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const id = getRouterParam(event, 'id')
  if (!id) throw new Error('missing job id')
  await requireJobAccess(user, id)
  await cancelJob(id)
  return { ok: true }
})
