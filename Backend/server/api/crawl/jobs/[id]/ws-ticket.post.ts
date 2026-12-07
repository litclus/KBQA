import { defineEventHandler, getRouterParam } from 'h3'
import { assertSameOrigin, requireUser } from '../../../../utils/auth'
import { issueWsTicket, requireJobAccess } from '../../../../utils/crawl'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const id = getRouterParam(event, 'id')
  if (!id) throw new Error('missing job id')
  const job = await requireJobAccess(user, id)
  return { ticket: await issueWsTicket(job), expiresIn: 120 }
})
