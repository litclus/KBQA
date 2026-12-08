import { requireRouteParam } from '../../../../utils/core/http'
import { defineEventHandler } from 'h3'
import { assertSameOrigin, requireUser } from '../../../../utils/security/auth'
import { issueWsTicket, requireJobAccess } from '../../../../utils/knowledge/crawl'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const id = requireRouteParam(event, 'id')
  const job = await requireJobAccess(user, id)
  return { ticket: await issueWsTicket(job), expiresIn: 120 }
})
