import { defineEventHandler } from 'h3'
import { audit } from '../../../../utils/ops/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../../../utils/security/auth'
import { createJob, getJob } from '../../../../utils/knowledge/crawl'
import { adminQuery } from '../../../../utils/core/db'
import { apiError, requireRouteParam } from '../../../../utils/core/http'
import { requireKbRole } from '../../../../utils/knowledge/kb'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const id = requireRouteParam(event, 'id')
  const job = await getJob(id)
  const kb = await requireKbRole(user, job.kb_id, ['owner', 'editor'])
  if (!job.target_id) apiError('CONFLICT', '该任务没有可重放的爬取目标', 409)

  const active = await adminQuery(
    `SELECT 1 FROM crawl_jobs
      WHERE target_id = $1 AND status IN ('queued','running','waiting_input')
      LIMIT 1`,
    [job.target_id]
  )
  if (active.rowCount) apiError('CONFLICT', '该目标还有进行中的任务', 409)

  const replayed = await createJob(kb, user, job.target_id)
  await audit({
    userId: user.id,
    kbId: kb.id,
    action: 'crawl.replay',
    detail: { sourceJobId: id, jobId: replayed.id, targetId: job.target_id },
    ip: clientIp(event)
  })
  return { job: replayed }
})
