import { appPool } from '../core/db'

export async function audit(input: {
  userId?: string | null
  kbId?: string | null
  action: string
  detail?: Record<string, unknown>
  ip?: string
}): Promise<void> {
  await appPool
    .query(
      `INSERT INTO audit_logs (user_id, kb_id, action, detail, ip)
       VALUES ($1,$2,$3,$4::jsonb,$5)`,
      [input.userId ?? null, input.kbId ?? null, input.action, JSON.stringify(input.detail ?? {}), input.ip ?? null]
    )
    .catch((error) => console.error('[audit]', error))
}
