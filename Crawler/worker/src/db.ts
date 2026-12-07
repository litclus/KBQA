import pg from 'pg'
import type { CrawlRecipe } from '@kbqa/shared'
import { DATABASE_URL } from './env'

const { Pool } = pg
export const pool = new Pool({ connectionString: DATABASE_URL, max: 5 })

export interface WorkerJob {
  id: string
  kb_id: string
  target_id: string | null
  status: string
  recipe: CrawlRecipe
  kb_name: string
}

export async function loadCrawlState(targetId: string): Promise<{ encrypted: string; expiresAt: Date } | null> {
  const result = await pool.query<{ encrypted_state: string; expires_at: Date }>(
    `SELECT encrypted_state, expires_at FROM crawl_states WHERE target_id = $1`,
    [targetId]
  )
  const row = result.rows[0]
  if (!row || row.expires_at.getTime() <= Date.now()) return null
  return { encrypted: row.encrypted_state, expiresAt: row.expires_at }
}

export async function saveCrawlState(targetId: string, encrypted: string, days: number): Promise<void> {
  await pool.query(
    `INSERT INTO crawl_states (target_id, encrypted_state, expires_at)
     VALUES ($1, $2, now() + ($3 || ' days')::interval)
     ON CONFLICT (target_id) DO UPDATE
       SET encrypted_state = EXCLUDED.encrypted_state,
           expires_at = EXCLUDED.expires_at,
           updated_at = now()`,
    [targetId, encrypted, String(days)]
  )
}

export async function loadJob(jobId: string): Promise<WorkerJob> {
  const result = await pool.query(
    `SELECT j.*, t.recipe, k.name AS kb_name
       FROM crawl_jobs j
       JOIN kbs k ON k.id = j.kb_id
       LEFT JOIN crawl_targets t ON t.id = j.target_id
      WHERE j.id = $1`,
    [jobId]
  )
  const row = result.rows[0]
  if (!row) throw new Error(`crawl job ${jobId} not found`)
  if (!row.recipe) throw new Error(`crawl job ${jobId} has no recipe`)
  return row as WorkerJob
}

export async function setJobStatus(
  jobId: string,
  status: string,
  extra: { stats?: unknown; error?: string | null; started?: boolean; finished?: boolean } = {}
): Promise<void> {
  await pool.query(
    `UPDATE crawl_jobs
        SET status = $2,
            stats = COALESCE($3::jsonb, stats),
            error = $4,
            started_at = CASE WHEN $5::boolean THEN COALESCE(started_at, now()) ELSE started_at END,
            finished_at = CASE WHEN $6::boolean THEN now() ELSE finished_at END
      WHERE id = $1`,
    [
      jobId,
      status,
      extra.stats === undefined ? null : JSON.stringify(extra.stats),
      extra.error ?? null,
      extra.started ?? false,
      extra.finished ?? false
    ]
  )
}

export interface PageInsert {
  id: string
  jobId: string
  kbId: string
  url: string
  finalUrl?: string
  title?: string
  status?: string
  contentType?: string
  contentHash?: string
  htmlPath?: string
  markdownPath?: string
  screenshotPath?: string
  filePath?: string
  metadata?: Record<string, unknown>
}

export async function insertPage(page: PageInsert): Promise<void> {
  await pool.query(
    `INSERT INTO crawl_pages
      (id, job_id, kb_id, url, final_url, title, status, content_type, content_hash,
       html_path, markdown_path, screenshot_path, file_path, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)`,
    [
      page.id,
      page.jobId,
      page.kbId,
      page.url,
      page.finalUrl ?? null,
      page.title ?? null,
      page.status ?? 'fetched',
      page.contentType ?? null,
      page.contentHash ?? null,
      page.htmlPath ?? null,
      page.markdownPath ?? null,
      page.screenshotPath ?? null,
      page.filePath ?? null,
      JSON.stringify(page.metadata ?? {})
    ]
  )
}

export async function closeDb(): Promise<void> {
  await pool.end()
}
