import { defineEventHandler, getRouterParam } from 'h3'
import { requireUser } from '../../../utils/auth'
import { withKb } from '../../../utils/db'
import { kbContext, requireKbRole } from '../../../utils/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const kbId = getRouterParam(event, 'id')
  if (!kbId) throw new Error('missing kb id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])

  const result = await withKb(kbContext(kb), (client) =>
    client.query(
      `SELECT d.id, d.title, d.source_type, d.source_url, d.file_path, d.status,
              d.version, d.content_hash, d.created_at, d.updated_at,
              (SELECT count(*)::int FROM sections s WHERE s.document_id = d.id) AS section_count,
              (SELECT count(*)::int FROM chunks c WHERE c.document_id = d.id) AS chunk_count
         FROM documents d
        ORDER BY d.updated_at DESC
        LIMIT 200`
    )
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
    }))
  }
})
