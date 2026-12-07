import { defineEventHandler } from 'h3'
import { assertSameOrigin, requireAdmin } from '../../utils/auth'
import { reconcileKbDatabase } from '../../utils/reconcile'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  await requireAdmin(event)
  return await reconcileKbDatabase()
})
