import { defineEventHandler } from 'h3'
import { requireAdmin } from '../../../utils/security/auth'
import { listProviders } from '../../../utils/config/providers'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  return { providers: await listProviders() }
})
