import { defineEventHandler } from 'h3'
import { requireUser } from '../../utils/auth'
import { listKbs } from '../../utils/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  return { kbs: await listKbs(user) }
})
