import { defineEventHandler } from 'h3'
import { requireUser } from '../../utils/security/auth'
import { appPool } from '../../utils/core/db'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const result = await appPool.query(
    `SELECT k.id, k.name, k.kb_id, k.scopes, k.last_used_at, k.expires_at, k.created_at,
            kb.name AS kb_name
       FROM api_keys k
       LEFT JOIN kbs kb ON kb.id = k.kb_id
      WHERE k.user_id = $1 AND k.revoked_at IS NULL
      ORDER BY k.created_at DESC`,
    [user.id]
  )
  return {
    keys: result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      kbId: row.kb_id,
      kbName: row.kb_name,
      scopes: row.scopes,
      lastUsedAt: row.last_used_at?.toISOString() ?? null,
      expiresAt: row.expires_at?.toISOString() ?? null,
      createdAt: row.created_at.toISOString()
    }))
  }
})
