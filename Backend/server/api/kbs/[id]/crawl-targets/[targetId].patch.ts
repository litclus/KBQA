import { defineEventHandler, readBody } from 'h3'
import { updateCrawlTargetInputSchema } from '@kbqa/shared'
import { audit } from '../../../../utils/ops/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../../../utils/security/auth'
import { updateTarget } from '../../../../utils/knowledge/crawl'
import { requireRouteParam } from '../../../../utils/core/http'
import { requireKbRole } from '../../../../utils/knowledge/kb'
import { parseInput } from '../../../../utils/core/validate'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const targetId = requireRouteParam(event, 'targetId')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor'])
  const input = parseInput(updateCrawlTargetInputSchema, (await readBody(event)) ?? {})
  const target = await updateTarget(kb.id, targetId, input)
  await audit({
    userId: user.id,
    kbId: kb.id,
    action: 'crawl.target.update',
    detail: { targetId, ...input },
    ip: clientIp(event)
  })
  return { target }
})
