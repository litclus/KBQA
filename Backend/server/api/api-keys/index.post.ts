import { randomBytes } from 'node:crypto'
import { defineEventHandler, readBody } from 'h3'
import { z } from 'zod'
import { audit } from '../../utils/ops/audit'
import { assertSameOrigin, clientIp, hashToken, requireUser } from '../../utils/security/auth'
import { appPool } from '../../utils/core/db'
import { requireKbRole } from '../../utils/knowledge/kb'
import { parseInput } from '../../utils/core/validate'

const inputSchema = z.object({
  name: z.string().min(1).max(80),
  kbId: z.string().uuid().optional(),
  scopes: z.array(z.string().max(40)).max(20).default(['kb:read']),
  expiresInDays: z.number().int().min(1).max(365).optional()
})

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const input = parseInput(inputSchema, await readBody(event))

  if (input.kbId) await requireKbRole(user, input.kbId, ['owner', 'editor'])

  const token = `kbqa_${randomBytes(32).toString('base64url')}`
  const result = await appPool.query(
    `INSERT INTO api_keys (user_id, kb_id, name, key_hash, scopes, expires_at)
     VALUES ($1,$2,$3,$4,$5, CASE WHEN $6::int IS NULL THEN NULL ELSE now() + ($6 || ' days')::interval END)
     RETURNING id, name, kb_id, scopes, expires_at, created_at`,
    [
      user.id,
      input.kbId ?? null,
      input.name,
      hashToken(token),
      input.scopes,
      input.expiresInDays ?? null
    ]
  )
  await audit({
    userId: user.id,
    kbId: input.kbId ?? null,
    action: 'api_key.create',
    detail: { name: input.name, scopes: input.scopes },
    ip: clientIp(event)
  })
  const row = result.rows[0]!
  return {
    key: token,
    record: {
      id: row.id,
      name: row.name,
      kbId: row.kb_id,
      scopes: row.scopes,
      expiresAt: row.expires_at?.toISOString() ?? null,
      createdAt: row.created_at.toISOString()
    }
  }
})
