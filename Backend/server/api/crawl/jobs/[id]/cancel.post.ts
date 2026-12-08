import { requireRouteParam } from '../../../../utils/core/http'
import { defineEventHandler } from 'h3'
import { audit } from '../../../../utils/ops/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../../../utils/security/auth'
import { cancelJob, requireJobAccess } from '../../../../utils/knowledge/crawl'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const id = requireRouteParam(event, 'id')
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
