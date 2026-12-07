import { defineEventHandler, getRouterParam, readBody } from 'h3'
import { z } from 'zod'
import { assertSameOrigin, requireUser } from '../../../../utils/auth'
import { createJob } from '../../../../utils/crawl'
import { requireKbRole } from '../../../../utils/kb'
import { parseInput } from '../../../../utils/validate'

const inputSchema = z.object({ targetId: z.string().uuid() })

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = getRouterParam(event, 'id')
  if (!kbId) throw new Error('missing kb id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor'])
  const input = parseInput(inputSchema, await readBody(event))
  return { job: await createJob(kb, user, input.targetId) }
})
