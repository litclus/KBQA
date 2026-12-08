import { defineEventHandler } from 'h3'
import { requireUser } from '../../../../utils/security/auth'
import { listTargets } from '../../../../utils/knowledge/crawl'
import { pageMeta, pagination, requireRouteParam } from '../../../../utils/core/http'
import { requireKbRole } from '../../../../utils/knowledge/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  const { limit, offset } = pagination(event)
  const { items, total } = await listTargets(kb.id, limit, offset)
  return { targets: items, pagination: pageMeta(total, limit, offset) }
})
