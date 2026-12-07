import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { adminPool, quoteIdent, withAdminTransaction } from './db'
import { boolEnv, env } from './env'

function escapeLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

function migrationPath(): string {
  const candidates = [
    resolve(process.cwd(), 'migrations/001_init.sql'),
    resolve(process.cwd(), 'Backend/migrations/001_init.sql'),
    resolve(process.cwd(), '../Backend/migrations/001_init.sql')
  ]
  const found = candidates.find((candidate) => existsSync(candidate))
  if (!found) throw new Error('Cannot find migrations/001_init.sql')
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

  const sql = readFileSync(migrationPath(), 'utf8')
  await adminPool.query(sql)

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
}
