import { defineEventHandler } from 'h3'
import { assertSameOrigin, rotateSession, serializeUser } from '../../utils/security/auth'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await rotateSession(event)
  return { user: serializeUser(user) }
})
