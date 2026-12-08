import { defineEventHandler } from 'h3'
import { requireUser } from '../../../../utils/security/auth'
import { requireJobAccess } from '../../../../utils/knowledge/crawl'
import { adminQuery, withKb } from '../../../../utils/core/db'
import { requireRouteParam } from '../../../../utils/core/http'
import { getKbForUser, kbContext } from '../../../../utils/knowledge/kb'

interface PageRow {
  id: string
  url: string
  final_url: string | null
  title: string | null
  status: string
  content_hash: string | null
  metadata: Record<string, unknown>
  created_at: Date
}

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const job = await requireJobAccess(user, requireRouteParam(event, 'id'))
  const kb = await getKbForUser(user, job.kb_id)

  const pages = await adminQuery<PageRow>(
    `SELECT id, url, final_url, title, status, content_hash, metadata, created_at
       FROM crawl_pages WHERE job_id = $1 ORDER BY url`,
    [job.id]
  )
  const documents = await withKb(kbContext(kb), (client) =>
    client.query(
      `SELECT d.id, d.title, d.source_url, d.status, d.version, d.updated_at,
              (SELECT count(*)::int FROM sections s WHERE s.document_id = d.id) AS sections,
              (SELECT count(*)::int FROM chunks c WHERE c.document_id = d.id) AS chunks
         FROM documents d
        WHERE d.metadata->>'jobId' = $1
        ORDER BY d.updated_at DESC`,
      [job.id]
    )
  )

  const byStatus: Record<string, number> = {}
  for (const page of pages.rows) {
    byStatus[page.status] = (byStatus[page.status] ?? 0) + 1
  }
  const documentRows = documents.rows.map((row) => ({
    id: row.id,
    title: row.title,
    url: row.source_url,
    status: row.status,
    version: row.version,
    sections: row.sections,
    chunks: row.chunks,
    updatedAt: row.updated_at.toISOString()
  }))

  return {
    job: {
      id: job.id,
      status: job.status,
      targetId: job.target_id,
      stats: job.stats,
      error: job.error,
      createdAt: job.created_at.toISOString(),
      startedAt: job.started_at?.toISOString() ?? null,
      finishedAt: job.finished_at?.toISOString() ?? null
    },
    summary: {
      pages: pages.rows.length,
      byStatus,
      documents: documentRows.length,
      sections: documentRows.reduce((total, row) => total + row.sections, 0),
      chunks: documentRows.reduce((total, row) => total + row.chunks, 0)
    },
    pages: pages.rows.map((page) => ({
      id: page.id,
      url: page.url,
      finalUrl: page.final_url,
      title: page.title,
      status: page.status,
      contentHash: page.content_hash,
      documentId: (page.metadata?.documentId as string | undefined) ?? null,
      sections: Number(page.metadata?.sections ?? 0),
      chunks: Number(page.metadata?.chunks ?? 0),
      ingestError: (page.metadata?.ingestError as string | undefined) ?? null,
      createdAt: page.created_at.toISOString()
    })),
    documents: documentRows
  }
})
