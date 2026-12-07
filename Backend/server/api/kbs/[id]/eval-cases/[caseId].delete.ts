import { requireRouteParam } from '../../../../utils/http'
import { defineEventHandler } from 'h3'
import { assertSameOrigin, requireUser } from '../../../../utils/auth'
import { adminQuery } from '../../../../utils/db'
import { requireKbRole } from '../../../../utils/kb'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const caseId = requireRouteParam(event, 'caseId')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor'])
  await adminQuery(`DELETE FROM eval_cases WHERE id = $1 AND kb_id = $2`, [caseId, kb.id])
  return { ok: true }
})
