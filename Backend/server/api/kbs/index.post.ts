import { createKbInputSchema } from '@kbqa/shared'
import { defineEventHandler, readBody } from 'h3'
import { audit } from '../../utils/ops/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../utils/security/auth'
import { apiError } from '../../utils/core/http'
import { createKb } from '../../utils/knowledge/kb'
import { parseInput } from '../../utils/core/validate'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  if (user.api_key_id) {
    apiError('FORBIDDEN', 'API Key 不能创建知识库', 403)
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
