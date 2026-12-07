import { defineEventHandler, getRouterParam } from 'h3'
import { audit } from '../../../../utils/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../../../utils/auth'
import { cancelJob, requireJobAccess } from '../../../../utils/crawl'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const id = getRouterParam(event, 'id')
  if (!id) throw new Error('missing job id')
  const job = await requireJobAccess(user, id)
  await cancelJob(id)
  await audit({
    userId: user.id,
    kbId: job.kb_id,
    action: 'crawl.cancel',
    detail: { jobId: id },
    ip: clientIp(event)
  })
  return { ok: true }
})
