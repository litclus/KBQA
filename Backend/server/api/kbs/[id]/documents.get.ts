import { defineEventHandler, getRouterParam } from 'h3'
import { requireUser } from '../../../utils/security/auth'
import { withKb } from '../../../utils/core/db'
import { pageMeta, pagination } from '../../../utils/core/http'
import { kbContext, requireKbRole } from '../../../utils/knowledge/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const kbId = getRouterParam(event, 'id')
  if (!kbId) return { documents: [], pagination: pageMeta(0, 0, 0) }
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  const { limit, offset } = pagination(event)

  const [result, count] = await withKb(kbContext(kb), (client) =>
    Promise.all([
      client.query(
        `SELECT d.id, d.title, d.source_type, d.source_url, d.file_path, d.status,
                d.version, d.content_hash, d.created_at, d.updated_at,
                (SELECT count(*)::int FROM sections s WHERE s.document_id = d.id) AS section_count,
                (SELECT count(*)::int FROM chunks c WHERE c.document_id = d.id) AS chunk_count
           FROM documents d
          ORDER BY d.updated_at DESC
          LIMIT $1 OFFSET $2`,
        [limit, offset]
      ),
      client.query<{ count: string }>(`SELECT count(*)::text AS count FROM documents`)
    ])
  )

  return {
    documents: result.rows.map((row) => ({
      id: row.id,
      title: row.title,
      sourceType: row.source_type,
      url: row.source_url,
      filePath: row.file_path,
      status: row.status,
      version: row.version,
      sections: row.section_count,
      chunks: row.chunk_count,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString()
    })),
    pagination: pageMeta(Number(count.rows[0]?.count ?? 0), limit, offset)
  }
})
