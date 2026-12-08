import pg from 'pg'
import { APP_DATABASE_URL, DATABASE_URL } from './env'

const { Pool } = pg
export const appPool = new Pool({ connectionString: APP_DATABASE_URL || DATABASE_URL, max: 5 })

const IDENT_RE = /^kb_[a-f0-9]{12}$/

function quoteIdent(value: string): string {
  if (!IDENT_RE.test(value)) throw new Error(`unsafe identifier: ${value}`)
  return `"${value}"`
}

export interface KbDbInfo {
  id: string
  schema_name: string
  role_name: string
}

export async function withKb<T>(
  kb: KbDbInfo,
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  const client = await appPool.connect()
  try {
    await client.query('BEGIN')
    await client.query(`SET LOCAL ROLE ${quoteIdent(kb.role_name)}`)
    await client.query(`SET LOCAL search_path = ${quoteIdent(kb.schema_name)}, public`)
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

export async function closeAppDb(): Promise<void> {
  await appPool.end()
}
