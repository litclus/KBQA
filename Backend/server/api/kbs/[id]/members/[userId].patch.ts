import { kbRoleSchema } from '@kbqa/shared'
import { defineEventHandler, readBody } from 'h3'
import { z } from 'zod'
import { audit } from '../../../../utils/ops/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../../../utils/security/auth'
import { appPool } from '../../../../utils/core/db'
import { apiError, requireRouteParam } from '../../../../utils/core/http'
import { requireKbRole } from '../../../../utils/knowledge/kb'
import { parseInput } from '../../../../utils/core/validate'

const inputSchema = z.object({ role: kbRoleSchema })

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const userId = requireRouteParam(event, 'userId')
  const kb = await requireKbRole(user, kbId, ['owner'])
  const input = parseInput(inputSchema, await readBody(event))

  if (input.role !== 'owner') {
    const owners = await appPool.query<{ count: string; role: string | null }>(
      `SELECT count(*) FILTER (WHERE role = 'owner')::text AS count,
              (SELECT role FROM kb_members WHERE kb_id = $1 AND user_id = $2) AS role
         FROM kb_members WHERE kb_id = $1`,
      [kb.id, userId]
    )
    if (owners.rows[0]?.role === 'owner' && Number(owners.rows[0]?.count ?? 0) <= 1) {
      apiError('CONFLICT', '知识库至少需要一个 owner', 409)
    }
  }

  const result = await appPool.query(
    `UPDATE kb_members SET role = $3 WHERE kb_id = $1 AND user_id = $2 RETURNING user_id, role`,
    [kb.id, userId, input.role]
  )
  if (!result.rowCount) apiError('NOT_FOUND', '成员不存在', 404)
  await audit({
    userId: user.id,
    kbId: kb.id,
    action: 'kb.member.role',
    detail: { target: userId, role: input.role },
    ip: clientIp(event)
  })
  return { ok: true }
})
