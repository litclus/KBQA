import { adminQuery, quoteIdent, withAdminTransaction } from '../core/db'

export interface ReconcileResult {
  orphanRoles: string[]
  orphanSchemas: string[]
  droppedRoles: string[]
}

/**
 * Repairs the one thing Postgres will not do automatically: when a KB schema is
 * dropped outside the API, the NOLOGIN owner role remains. Schemas without a
 * matching `kbs` row are reported but never dropped automatically.
 */
export async function reconcileKbDatabase(): Promise<ReconcileResult> {
  const kbs = await adminQuery<{ role_name: string; schema_name: string }>(
    `SELECT role_name, schema_name FROM kbs`
  )
  const knownRoles = new Set(kbs.rows.map((row) => row.role_name))
  const knownSchemas = new Set(kbs.rows.map((row) => row.schema_name))

  const roles = await adminQuery<{ rolname: string }>(
    `SELECT rolname FROM pg_roles WHERE rolname ~ '^kb_[a-f0-9]{12}$'`
  )
  const schemas = await adminQuery<{ nspname: string }>(
    `SELECT nspname FROM pg_namespace WHERE nspname ~ '^kb_[a-f0-9]{12}$'`
  )

  const orphanRoles = roles.rows.map((row) => row.rolname).filter((name) => !knownRoles.has(name))
  const orphanSchemas = schemas.rows
    .map((row) => row.nspname)
    .filter((name) => !knownSchemas.has(name))

  const droppedRoles: string[] = []
  for (const role of orphanRoles) {
    // A role that still owns a schema is not an orphan in the dangerous sense.
    const stillUsed = await adminQuery(`SELECT 1 FROM pg_namespace WHERE nspowner = (SELECT oid FROM pg_roles WHERE rolname = $1)`, [role])
    if (stillUsed.rowCount) continue

    await withAdminTransaction(async (client) => {
      await client.query(`DROP OWNED BY ${quoteIdent(role)}`)
      await client.query(`REVOKE ${quoteIdent(role)} FROM kbqa_app`).catch(() => undefined)
      await client.query(`DROP ROLE IF EXISTS ${quoteIdent(role)}`)
    })
    droppedRoles.push(role)
  }

  return {
    orphanRoles: orphanRoles.filter((role) => !droppedRoles.includes(role)),
    orphanSchemas,
    droppedRoles
  }
}
