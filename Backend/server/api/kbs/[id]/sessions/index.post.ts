import { apiError, requireRouteParam } from '../../../../utils/core/http'
import { z } from 'zod'
import { defineEventHandler,  readBody } from 'h3'
import { assertSameOrigin, requireUser } from '../../../../utils/security/auth'
import { appPool } from '../../../../utils/core/db'
import { requireKbRole } from '../../../../utils/knowledge/kb'
import { parseInput } from '../../../../utils/core/validate'

const inputSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().max(80).optional()
})

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  const input = parseInput(inputSchema, (await readBody(event)) ?? {})
  const result = await appPool.query(
    `INSERT INTO chat_sessions (id, kb_id, user_id, title)
     VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4)
     ON CONFLICT (id) DO NOTHING
     RETURNING id, kb_id, title, created_at, updated_at`,
    [input.id ?? null, kb.id, user.id, input.title?.trim() || '新对话']
  )
  let row = result.rows[0]
  if (!row && input.id) {
    const existing = await appPool.query(
      `SELECT id, kb_id, title, created_at, updated_at FROM chat_sessions
        WHERE id = $1 AND kb_id = $2 AND user_id = $3`,
      [input.id, kb.id, user.id]
    )
    row = existing.rows[0]
  }
  if (!row) apiError('CONFLICT', '会话 ID 冲突', 409)
  return {
    session: {
      id: row.id,
      kbId: row.kb_id,
      title: row.title,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString()
    }
  }
})
