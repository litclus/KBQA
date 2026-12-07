import { randomUUID } from 'node:crypto'
import type { CreateKbInput, Kb, KbRole } from '@kbqa/shared'
import { createError } from 'h3'
import { intEnv } from './env'
import {
  adminQuery,
  quoteIdent,
  withAdminTransaction,
  type DbClient,
  type KbContext
} from './db'
import type { UserRow } from './auth'

interface KbRow {
  id: string
  slug: string
  name: string
  description: string | null
  schema_name: string
  role_name: string
  status: 'active' | 'deleting' | 'deleted'
  settings: Record<string, unknown> | null
  created_at: Date
  updated_at: Date
  member_role?: KbRole
}

function mapKb(row: KbRow): Kb {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    schemaName: row.schema_name,
    roleName: row.role_name,
    status: row.status,
    role: row.member_role,
    settings: (row.settings ?? {}) as Kb['settings'],
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString()
  }
}

export function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  return slug || 'kb'
}

export async function createKb(user: UserRow, input: CreateKbInput): Promise<Kb> {
  const id = randomUUID()
  const short = id.replace(/-/g, '').slice(0, 12)
  const schemaName = `kb_${short}`
  const roleName = schemaName
  const baseSlug = input.slug || slugify(input.name)
  const slug = `${baseSlug}-${short.slice(0, 4)}`

  await withAdminTransaction(async (client) => {
    await client.query(
      `INSERT INTO kbs (id, slug, name, description, schema_name, role_name, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, slug, input.name, input.description ?? null, schemaName, roleName, user.id]
    )
    await client.query(`INSERT INTO kb_members (kb_id, user_id, role) VALUES ($1, $2, 'owner')`, [
      id,
      user.id
    ])

    await client.query(`CREATE ROLE ${quoteIdent(roleName)} NOLOGIN IN ROLE kb`)
    await client.query(`GRANT ${quoteIdent(roleName)} TO kbqa_app`)
    await client.query(
      `CREATE SCHEMA ${quoteIdent(schemaName)} AUTHORIZATION ${quoteIdent(roleName)}`
    )

    await client.query(`SET LOCAL ROLE ${quoteIdent(roleName)}`)
    await client.query(`SET LOCAL search_path = ${quoteIdent(schemaName)}, public`)
    await createKbTables(client, schemaName)
    await client.query('RESET ROLE')
  })

  const result = await adminQuery<KbRow>(
    `SELECT k.*, 'owner'::text AS member_role FROM kbs k WHERE k.id = $1`,
    [id]
  )
  return mapKb(result.rows[0]!)
}

async function createKbTables(client: DbClient, schemaName: string): Promise<void> {
  const dim = Math.max(32, intEnv('EMBEDDING_DIM', 1024))
  const schema = quoteIdent(schemaName)

  await client.query(`
    CREATE TABLE IF NOT EXISTS documents (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      source_type text NOT NULL DEFAULT 'html',
      source_url text,
      file_path text,
      title text NOT NULL DEFAULT '',
      lang text,
      content_hash text,
      version integer NOT NULL DEFAULT 1,
      status text NOT NULL DEFAULT 'active',
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS documents_source_idx ON documents(source_url);
    CREATE INDEX IF NOT EXISTS documents_hash_idx ON documents(content_hash);

    CREATE TABLE IF NOT EXISTS sections (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      parent_id uuid REFERENCES sections(id) ON DELETE CASCADE,
      level integer NOT NULL DEFAULT 0,
      heading text NOT NULL DEFAULT '',
      path text NOT NULL DEFAULT '',
      ord integer NOT NULL DEFAULT 0,
      page_from integer,
      page_to integer,
      content_md text NOT NULL DEFAULT '',
      token_count integer NOT NULL DEFAULT 0,
      summary text NOT NULL DEFAULT '',
      keywords text[] NOT NULL DEFAULT '{}',
      entities text[] NOT NULL DEFAULT '{}',
      questions text[] NOT NULL DEFAULT '{}',
      section_type text NOT NULL DEFAULT 'other',
      quality numeric NOT NULL DEFAULT 1,
      section_hash text,
      analysis_status text NOT NULL DEFAULT 'pending',
      analysis_model text,
      prompt_version text,
      manual boolean NOT NULL DEFAULT false,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS sections_document_idx ON sections(document_id, ord);
    CREATE INDEX IF NOT EXISTS sections_hash_idx ON sections(section_hash);

    CREATE TABLE IF NOT EXISTS chunks (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      section_id uuid NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      chunk_index integer NOT NULL DEFAULT 0,
      content text NOT NULL,
      search_text text NOT NULL DEFAULT '',
      token_count integer NOT NULL DEFAULT 0,
      page_from integer,
      page_to integer,
      content_hash text,
      embedding vector(${dim}),
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS chunks_document_idx ON chunks(document_id);
    CREATE INDEX IF NOT EXISTS chunks_section_idx ON chunks(section_id);
    CREATE INDEX IF NOT EXISTS chunks_hash_idx ON chunks(content_hash);
  `)

  await client.query(`
    DO $$
    BEGIN
      EXECUTE 'CREATE INDEX IF NOT EXISTS chunks_embedding_idx ON ${schema}.chunks USING hnsw (embedding vector_cosine_ops)';
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'HNSW index skipped: %', SQLERRM;
    END $$;
  `)

  await client.query(`
    DO $$
    BEGIN
      EXECUTE 'CREATE INDEX IF NOT EXISTS chunks_bm25_idx ON ${schema}.chunks USING bm25 (id, (content::pdb.jieba), (search_text::pdb.jieba)) WITH (key_field = ''id'')';
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'BM25 index skipped: %', SQLERRM;
    END $$;
  `)
}

export async function listKbs(user: UserRow): Promise<Kb[]> {
  const result = await adminQuery<KbRow>(
    `SELECT k.*, m.role AS member_role
       FROM kbs k
       LEFT JOIN kb_members m ON m.kb_id = k.id AND m.user_id = $1
      WHERE k.status = 'active'
        AND ($2::boolean OR m.user_id IS NOT NULL)
        AND ($3::uuid IS NULL OR k.id = $3)
      ORDER BY k.created_at DESC`,
    [user.id, user.role === 'admin', user.api_key_kb_id ?? null]
  )
  return result.rows.map(mapKb)
}

export function requiredScope(roles: KbRole[]): string {
  if (roles.length === 1 && roles[0] === 'owner') return 'kb:admin'
  if (roles.includes('editor') && !roles.includes('viewer')) return 'kb:write'
  return 'kb:read'
}

function assertApiKeyAccess(user: UserRow, kbId: string, roles: KbRole[]): void {
  if (!user.api_key_id) return
  if (user.api_key_kb_id && user.api_key_kb_id !== kbId) {
    throw createError({ statusCode: 403, statusMessage: 'API Key 无权访问该知识库' })
  }
  const scopes = user.api_key_scopes ?? []
  const required = requiredScope(roles)
  const allowed =
    scopes.includes('*') ||
    scopes.includes(required) ||
    (required === 'kb:read' && (scopes.includes('kb:write') || scopes.includes('kb:admin'))) ||
    (required === 'kb:write' && scopes.includes('kb:admin'))
  if (!allowed) {
    throw createError({ statusCode: 403, statusMessage: 'API Key 权限不足' })
  }
}

export async function getKbForUser(user: UserRow, kbId: string): Promise<Kb> {
  const result = await adminQuery<KbRow>(
    `SELECT k.*, m.role AS member_role
       FROM kbs k
       LEFT JOIN kb_members m ON m.kb_id = k.id AND m.user_id = $1
      WHERE k.id = $2 AND k.status = 'active'`,
    [user.id, kbId]
  )
  const row = result.rows[0]
  if (!row) throw createError({ statusCode: 404, statusMessage: '知识库不存在' })
  if (user.role !== 'admin' && !row.member_role) {
    throw createError({ statusCode: 403, statusMessage: '没有该知识库的访问权限' })
  }
  if (user.api_key_id) {
    assertApiKeyAccess(user, kbId, ['owner', 'editor', 'viewer'])
  } else if (user.api_key_kb_id && user.api_key_kb_id !== kbId) {
    throw createError({ statusCode: 403, statusMessage: 'API Key 无权访问该知识库' })
  }
  return mapKb({ ...row, member_role: row.member_role ?? 'owner' })
}

export function kbContext(kb: Kb): KbContext {
  return { schemaName: kb.schemaName, roleName: kb.roleName }
}

export async function requireKbRole(
  user: UserRow,
  kbId: string,
  roles: KbRole[] = ['owner', 'editor', 'viewer']
): Promise<Kb> {
  const kb = await getKbForUser(user, kbId)
  const role = user.role === 'admin' ? 'owner' : kb.role
  if (!role || !roles.includes(role)) {
    throw createError({ statusCode: 403, statusMessage: '权限不足' })
  }
  assertApiKeyAccess(user, kbId, roles)
  return kb
}

export async function dropKb(kbId: string): Promise<void> {
  const result = await adminQuery<KbRow>(`SELECT * FROM kbs WHERE id = $1`, [kbId])
  const row = result.rows[0]
  if (!row) return

  await withAdminTransaction(async (client) => {
    await client.query(`DROP SCHEMA IF EXISTS ${quoteIdent(row.schema_name)} CASCADE`)
    await client.query(`DROP OWNED BY ${quoteIdent(row.role_name)}`)
    await client.query(`REVOKE ${quoteIdent(row.role_name)} FROM kbqa_app`).catch(() => undefined)
    await client.query(`DROP ROLE IF EXISTS ${quoteIdent(row.role_name)}`)
    await client.query(`DELETE FROM kbs WHERE id = $1`, [kbId])
  })
}
