import { defineEventHandler } from 'h3'
import { requireUser } from '../../utils/security/auth'
import { listKbs } from '../../utils/knowledge/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  return { kbs: await listKbs(user) }
})
