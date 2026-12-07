import { createKbInputSchema } from '@kbqa/shared'
import { createError, defineEventHandler, readBody } from 'h3'
import { audit } from '../../utils/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../utils/auth'
import { createKb } from '../../utils/kb'
import { parseInput } from '../../utils/validate'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  if (user.api_key_id) {
    throw createError({ statusCode: 403, statusMessage: 'API Key 不能创建知识库' })
  }
  const input = parseInput(createKbInputSchema, await readBody(event))
  const kb = await createKb(user, input)
  await audit({
    userId: user.id,
    kbId: kb.id,
    action: 'kb.create',
    detail: { name: kb.name },
    ip: clientIp(event)
  })
  return { kb }
})
