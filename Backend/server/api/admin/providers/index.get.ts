import { defineEventHandler } from 'h3'
import { requireAdmin } from '../../../utils/auth'
import { listProviders } from '../../../utils/providers'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  return { providers: await listProviders() }
})
