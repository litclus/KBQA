import { defineEventHandler } from 'h3'
import { assertSameOrigin, revokeSession } from '../../utils/security/auth'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  await revokeSession(event)
  return { ok: true }
})
