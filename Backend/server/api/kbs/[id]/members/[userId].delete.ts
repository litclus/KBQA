import { defineEventHandler } from 'h3'
import { audit } from '../../../../utils/ops/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../../../utils/security/auth'
import { appPool } from '../../../../utils/core/db'
import { apiError, requireRouteParam } from '../../../../utils/core/http'
import { requireKbRole } from '../../../../utils/knowledge/kb'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const userId = requireRouteParam(event, 'userId')
  const kb = await requireKbRole(user, kbId, ['owner'])

  const target = await appPool.query(
    `SELECT role FROM kb_members WHERE kb_id = $1 AND user_id = $2`,
    [kb.id, userId]
  )
  if (!target.rowCount) apiError('NOT_FOUND', '成员不存在', 404)
  if (target.rows[0].role === 'owner') {
    const owners = await appPool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM kb_members WHERE kb_id = $1 AND role = 'owner'`,
      [kb.id]
    )
    if (Number(owners.rows[0]?.count ?? 0) <= 1) {
      apiError('CONFLICT', '知识库至少需要一个 owner', 409)
    }
  }

  await appPool.query(`DELETE FROM kb_members WHERE kb_id = $1 AND user_id = $2`, [kb.id, userId])
  await audit({
    userId: user.id,
    kbId: kb.id,
    action: 'kb.member.remove',
    detail: { target: userId },
    ip: clientIp(event)
  })
  return { ok: true }
})
