import { createError, defineEventHandler, getRouterParam } from 'h3'
import { audit } from '../../../../utils/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../../../utils/auth'
import { appPool } from '../../../../utils/db'
import { requireKbRole } from '../../../../utils/kb'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = getRouterParam(event, 'id')
  const userId = getRouterParam(event, 'userId')
  if (!kbId || !userId) throw new Error('missing id')
  const kb = await requireKbRole(user, kbId, ['owner'])

  const target = await appPool.query(
    `SELECT role FROM kb_members WHERE kb_id = $1 AND user_id = $2`,
    [kb.id, userId]
  )
  if (!target.rowCount) throw createError({ statusCode: 404, statusMessage: '成员不存在' })
  if (target.rows[0].role === 'owner') {
    const owners = await appPool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM kb_members WHERE kb_id = $1 AND role = 'owner'`,
      [kb.id]
    )
    if (Number(owners.rows[0]?.count ?? 0) <= 1) {
      throw createError({ statusCode: 409, statusMessage: '知识库至少需要一个 owner' })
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
