import { defineEventHandler, getQuery } from 'h3'
import { requireAdmin } from '../../utils/auth'
import { adminQuery } from '../../utils/db'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const query = getQuery(event)
  const limit = Math.min(200, Math.max(1, Number(query.limit ?? 50)))
  const offset = Math.max(0, Number(query.offset ?? 0))
  const result = await adminQuery(
    `SELECT a.id, a.action, a.detail, a.ip, a.created_at,
            u.username, kb.name AS kb_name
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       LEFT JOIN kbs kb ON kb.id = a.kb_id
      ORDER BY a.created_at DESC
      LIMIT $1 OFFSET $2`,
    [limit, offset]
  )
  return {
    logs: result.rows.map((row) => ({
      id: row.id,
      action: row.action,
      detail: row.detail,
      ip: row.ip,
      username: row.username,
      kbName: row.kb_name,
      createdAt: row.created_at.toISOString()
    }))
  }
})
