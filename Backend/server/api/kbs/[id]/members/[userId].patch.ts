import { kbRoleSchema } from '@kbqa/shared'
import { createError, defineEventHandler, getRouterParam, readBody } from 'h3'
import { z } from 'zod'
import { audit } from '../../../../utils/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../../../utils/auth'
import { appPool } from '../../../../utils/db'
import { requireKbRole } from '../../../../utils/kb'
import { parseInput } from '../../../../utils/validate'

const inputSchema = z.object({ role: kbRoleSchema })

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = getRouterParam(event, 'id')
  const userId = getRouterParam(event, 'userId')
  if (!kbId || !userId) throw new Error('missing id')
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
      throw createError({ statusCode: 409, statusMessage: '知识库至少需要一个 owner' })
    }
  }

  const result = await appPool.query(
    `UPDATE kb_members SET role = $3 WHERE kb_id = $1 AND user_id = $2 RETURNING user_id, role`,
    [kb.id, userId, input.role]
  )
  if (!result.rowCount) throw createError({ statusCode: 404, statusMessage: '成员不存在' })
  await audit({
    userId: user.id,
    kbId: kb.id,
    action: 'kb.member.role',
    detail: { target: userId, role: input.role },
    ip: clientIp(event)
  })
  return { ok: true }
})
