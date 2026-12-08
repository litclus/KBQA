import { defineEventHandler } from 'h3'
import { computeAlerts } from '../../utils/ops/alerts'
import { requireAdmin } from '../../utils/security/auth'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  return computeAlerts()
})
