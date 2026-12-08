import { addKbMemberInputSchema } from '@kbqa/shared'
import { defineEventHandler, readBody } from 'h3'
import { audit } from '../../../../utils/ops/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../../../utils/security/auth'
import { appPool } from '../../../../utils/core/db'
import { apiError, requireRouteParam } from '../../../../utils/core/http'
import { requireKbRole } from '../../../../utils/knowledge/kb'
import { parseInput } from '../../../../utils/core/validate'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const kb = await requireKbRole(user, kbId, ['owner'])
  const input = parseInput(addKbMemberInputSchema, await readBody(event))

  const found = await appPool.query(
    `SELECT id, username FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($1) LIMIT 1`,
    [input.username]
  )
  const target = found.rows[0]
  if (!target) apiError('NOT_FOUND', '用户不存在', 404)

  await appPool.query(
    `INSERT INTO kb_members (kb_id, user_id, role) VALUES ($1,$2,$3)
     ON CONFLICT (kb_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
    [kb.id, target.id, input.role]
  )
  await audit({
    userId: user.id,
    kbId: kb.id,
    action: 'kb.member.upsert',
    detail: { target: target.username, role: input.role },
    ip: clientIp(event)
  })
  return { ok: true, member: { userId: target.id, username: target.username, role: input.role } }
})
