import { defineEventHandler } from 'h3'
import { requireUser } from '../../../../utils/security/auth'
import { listJobs } from '../../../../utils/knowledge/crawl'
import { pageMeta, pagination, requireRouteParam } from '../../../../utils/core/http'
import { requireKbRole } from '../../../../utils/knowledge/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  const { limit, offset } = pagination(event)
  const { items, total } = await listJobs(kb.id, limit, offset)
  return { jobs: items, pagination: pageMeta(total, limit, offset) }
})
