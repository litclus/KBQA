import { requireRouteParam } from '../../../../utils/http'
import { defineEventHandler,  readBody } from 'h3'
import { z } from 'zod'
import { audit } from '../../../../utils/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../../../utils/auth'
import { createJob } from '../../../../utils/crawl'
import { requireKbRole } from '../../../../utils/kb'
import { parseInput } from '../../../../utils/validate'

const inputSchema = z.object({ targetId: z.string().uuid() })

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor'])
  const input = parseInput(inputSchema, await readBody(event))
  const job = await createJob(kb, user, input.targetId)
  await audit({
    userId: user.id,
    kbId: kb.id,
    action: 'crawl.start',
    detail: { jobId: job.id, targetId: input.targetId },
    ip: clientIp(event)
  })
  return { job }
})
