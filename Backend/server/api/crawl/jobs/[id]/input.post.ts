import { requireRouteParam } from '../../../../utils/http'
import { crawlInputSchema } from '@kbqa/shared'
import { defineEventHandler,  readBody } from 'h3'
import { assertSameOrigin, requireUser } from '../../../../utils/auth'
import { requireJobAccess, sendJobInput } from '../../../../utils/crawl'
import { parseInput } from '../../../../utils/validate'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const id = requireRouteParam(event, 'id')
  await requireJobAccess(user, id)
  const input = parseInput(crawlInputSchema, await readBody(event))
  await sendJobInput(id, input)
  return { ok: true }
})
