import { defineEventHandler } from 'h3'
import { audit } from '../../utils/ops/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../utils/security/auth'
import { appPool } from '../../utils/core/db'
import { apiError, requireRouteParam } from '../../utils/core/http'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const id = requireRouteParam(event, 'id')
  const result = await appPool.query(
    `UPDATE api_keys SET revoked_at = now()
      WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
      RETURNING kb_id, name`,
    [id, user.id]
  )
  if (!result.rowCount) apiError('NOT_FOUND', 'API Key 不存在', 404)
  await audit({
    userId: user.id,
    kbId: result.rows[0].kb_id,
    action: 'api_key.revoke',
    detail: { name: result.rows[0].name },
    ip: clientIp(event)
  })
  return { ok: true }
})
