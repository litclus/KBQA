import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { hash as argonHash } from '@node-rs/argon2'
import { adminPool, quoteIdent, withAdminTransaction } from './db'
import { boolEnv, env } from '../config/env'

function escapeLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

function migrationDir(): string {
  const candidates = [
    resolve(process.cwd(), 'migrations'),
    resolve(process.cwd(), 'Backend/migrations'),
    resolve(process.cwd(), '../Backend/migrations')
  ]
  const found = candidates.find((candidate) => existsSync(candidate))
  if (!found) throw new Error('Cannot find migrations directory')
  return found
}

let bootstrapped: Promise<void> | null = null

export function ensureBootstrap(): Promise<void> {
  if (!bootstrapped) {
    bootstrapped = doBootstrap().catch((error) => {
      bootstrapped = null
      throw error
    })
  }
  return bootstrapped
}

async function doBootstrap(): Promise<void> {
  if (!boolEnv('AUTO_MIGRATE', true)) return

  const appPassword = env('APP_DB_PASSWORD', 'kbqa_app')
  const appRole = env('APP_DB_ROLE', 'kbqa_app')
  const quotedAppRole = quoteIdent(appRole)

  await withAdminTransaction(async (client) => {
    await client.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kb') THEN
          CREATE ROLE kb NOLOGIN;
        END IF;
      END $$;
    `)

    await client.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${escapeLiteral(appRole)}) THEN
          EXECUTE 'CREATE ROLE ${quotedAppRole} LOGIN NOINHERIT PASSWORD ' || quote_literal(${escapeLiteral(appPassword)});
        ELSE
          EXECUTE 'ALTER ROLE ${quotedAppRole} WITH LOGIN NOINHERIT PASSWORD ' || quote_literal(${escapeLiteral(appPassword)});
        END IF;
      END $$;
    `)

    await client.query(`
      DO $$
      BEGIN
        EXECUTE 'GRANT CONNECT ON DATABASE ' || quote_ident(current_database()) || ' TO ${quotedAppRole}';
      END $$;
    `)
  })

  await adminPool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      hash text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `)

  const directory = migrationDir()
  const files = readdirSync(directory)
    .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
    .sort()
  for (const file of files) {
    const sql = readFileSync(resolve(directory, file), 'utf8')
    const hash = createHash('sha256').update(sql).digest('hex')
    const applied = await adminPool.query<{ hash: string }>(
      `SELECT hash FROM schema_migrations WHERE name = $1`,
      [file]
    )
    if (applied.rows[0]) {
      if (applied.rows[0].hash !== hash) {
        throw new Error(`Migration ${file} changed after it was applied`)
      }
      continue
    }
    if (!sql.trim()) continue
    await withAdminTransaction(async (client) => {
      await client.query(sql)
      await client.query(`INSERT INTO schema_migrations (name, hash) VALUES ($1, $2)`, [
        file,
        hash
      ])
    })
  }

  await withAdminTransaction(async (client) => {
    await client.query(`GRANT USAGE ON SCHEMA public TO ${quotedAppRole}`)
    await client.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${quotedAppRole}`
    )
    await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${quotedAppRole}`)
    await client.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${quotedAppRole}`)
    await client.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${quotedAppRole}`
    )
    await client.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${quotedAppRole}`
    )
  })

  await ensureBootstrapAdmin()
}

async function ensureBootstrapAdmin(): Promise<void> {
  const username = env('BOOTSTRAP_ADMIN_USERNAME').trim()
  const password = env('BOOTSTRAP_ADMIN_PASSWORD')
  if (!username || !password) return

  const existing = await adminPool.query(`SELECT 1 FROM users WHERE lower(username) = lower($1)`, [
    username
  ])
  if (existing.rowCount) return

  const passwordHash = await argonHash(password)
  await adminPool.query(
    `INSERT INTO users (username, email, password_hash, role)
     VALUES ($1, NULL, $2, 'admin')
     ON CONFLICT DO NOTHING`,
    [username, passwordHash]
  )
  console.log(`[kbqa] bootstrap admin ${username} created`)
}
