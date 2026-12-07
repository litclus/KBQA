import { defineEventHandler } from 'h3'
import { requireUser, serializeUser } from '../../utils/auth'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  return { user: serializeUser(user) }
})
