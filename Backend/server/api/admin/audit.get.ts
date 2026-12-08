import { defineEventHandler } from 'h3'
import { requireAdmin } from '../../utils/security/auth'
import { adminQuery } from '../../utils/core/db'
import { pageMeta, pagination } from '../../utils/core/http'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const { limit, offset } = pagination(event)
  const [result, count] = await Promise.all([
    adminQuery(
      `SELECT a.id, a.action, a.detail, a.ip, a.created_at,
              u.username, kb.name AS kb_name
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.user_id
         LEFT JOIN kbs kb ON kb.id = a.kb_id
        ORDER BY a.created_at DESC
        LIMIT $1 OFFSET $2`,
      [limit, offset]
    ),
    adminQuery<{ count: string }>(`SELECT count(*)::text AS count FROM audit_logs`)
  ])
  const total = Number(count.rows[0]?.count ?? 0)
  return {
    logs: result.rows.map((row) => ({
      id: row.id,
      action: row.action,
      detail: row.detail,
      ip: row.ip,
      username: row.username,
      kbName: row.kb_name,
      createdAt: row.created_at.toISOString()
    })),
    pagination: pageMeta(total, limit, offset)
  }
})
