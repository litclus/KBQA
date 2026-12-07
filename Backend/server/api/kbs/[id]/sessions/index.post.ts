import { requireRouteParam } from '../../../../utils/http'
import { z } from 'zod'
import { defineEventHandler,  readBody } from 'h3'
import { assertSameOrigin, requireUser } from '../../../../utils/auth'
import { appPool } from '../../../../utils/db'
import { requireKbRole } from '../../../../utils/kb'
import { parseInput } from '../../../../utils/validate'

const inputSchema = z.object({ title: z.string().max(80).optional() })

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  const input = parseInput(inputSchema, (await readBody(event)) ?? {})
  const result = await appPool.query(
    `INSERT INTO chat_sessions (kb_id, user_id, title) VALUES ($1,$2,$3)
     RETURNING id, kb_id, title, created_at, updated_at`,
    [kb.id, user.id, input.title?.trim() || '新对话']
  )
  const row = result.rows[0]!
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
