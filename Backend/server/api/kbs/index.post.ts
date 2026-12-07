import { createKbInputSchema } from '@kbqa/shared'
import { defineEventHandler, readBody } from 'h3'
import { assertSameOrigin, requireUser } from '../../utils/auth'
import { createKb } from '../../utils/kb'
import { parseInput } from '../../utils/validate'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const input = parseInput(createKbInputSchema, await readBody(event))
  return { kb: await createKb(user, input) }
})
