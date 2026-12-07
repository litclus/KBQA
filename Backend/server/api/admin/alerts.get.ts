import { defineEventHandler } from 'h3'
import { computeAlerts } from '../../utils/alerts'
import { requireAdmin } from '../../utils/auth'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  return computeAlerts()
})
