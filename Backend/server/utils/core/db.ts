import pg from 'pg'
import { env } from '../config/env'

const { Pool } = pg

export type DbClient = pg.PoolClient

const common = {
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 8_000
}

export const adminPool = new Pool({
  ...common,
  connectionString: env('DATABASE_URL', 'postgres://kbqa:kbqa@localhost:5432/kbqa')
})

export const appPool = new Pool({
  ...common,
  connectionString: env('APP_DATABASE_URL', 'postgres://kbqa_app:kbqa_app@localhost:5432/kbqa')
})

adminPool.on('error', (error) => console.error('[db:admin]', error))
appPool.on('error', (error) => console.error('[db:app]', error))

export const IDENT_RE = /^(kb_[a-f0-9]{12}|kb|kbqa_app)$/

export function quoteIdent(identifier: string): string {
  if (!IDENT_RE.test(identifier)) {
    throw new Error(`Unsafe SQL identifier: ${identifier}`)
  }
  return `"${identifier}"`
}

export async function adminQuery<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<pg.QueryResult<T>> {
  return adminPool.query<T>(text, params)
}

export async function withAdminTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T> {
  const client = await adminPool.connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export interface KbContext {
  schemaName: string
  roleName: string
}

/**
 * Runs a query in the KB schema as its owner role. `SET LOCAL` is scoped to the
 * transaction, so pooled connections cannot leak privileges between KBs.
 */
export async function withKb<T>(kb: KbContext, fn: (client: DbClient) => Promise<T>): Promise<T> {
  const client = await appPool.connect()
  try {
    await client.query('BEGIN')
    await client.query(`SET LOCAL ROLE ${quoteIdent(kb.roleName)}`)
    await client.query(`SET LOCAL search_path = ${quoteIdent(kb.schemaName)}, public`)
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export async function closeDb(): Promise<void> {
  await Promise.allSettled([adminPool.end(), appPool.end()])
}
