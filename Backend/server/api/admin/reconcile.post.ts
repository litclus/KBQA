import { defineEventHandler } from 'h3'
import { assertSameOrigin, requireAdmin } from '../../utils/security/auth'
import { reconcileKbDatabase } from '../../utils/knowledge/reconcile'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  await requireAdmin(event)
  return await reconcileKbDatabase()
})
