import { createError, defineEventHandler, getRouterParam } from 'h3'
import { audit } from '../../utils/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../utils/auth'
import { appPool } from '../../utils/db'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const id = getRouterParam(event, 'id')
  if (!id) throw new Error('missing key id')
  const result = await appPool.query(
    `UPDATE api_keys SET revoked_at = now()
      WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
      RETURNING kb_id, name`,
    [id, user.id]
  )
  if (!result.rowCount) throw createError({ statusCode: 404, statusMessage: 'API Key 不存在' })
  await audit({
    userId: user.id,
    kbId: result.rows[0].kb_id,
    action: 'api_key.revoke',
    detail: { name: result.rows[0].name },
    ip: clientIp(event)
  })
  return { ok: true }
})
