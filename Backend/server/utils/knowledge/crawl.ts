import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import type { CrawlInput, CrawlRecipe, Kb } from '@kbqa/shared'
import { adminQuery } from '../core/db'
import { env } from '../config/env'
import { apiError } from '../core/http'
import { getKbForUser } from './kb'
import { redis } from '../core/redis'
import type { UserRow } from '../security/auth'

export interface CrawlTargetRow {
  id: string
  kb_id: string
  name: string
  recipe: CrawlRecipe
  enabled: boolean
  schedule: string | null
  schedule_minutes: number | null
  next_run_at: Date | null
  last_run_at: Date | null
  created_at: Date
}

export interface CrawlJobRow {
  id: string
  kb_id: string
  target_id: string | null
  status: string
  stats: Record<string, unknown>
  error: string | null
  created_at: Date
  started_at: Date | null
  finished_at: Date | null
}

export function mapTarget(row: CrawlTargetRow) {
  return {
    id: row.id,
    kbId: row.kb_id,
    name: row.name,
    recipe: row.recipe,
    enabled: row.enabled,
    schedule: row.schedule,
    scheduleMinutes: row.schedule_minutes,
    nextRunAt: row.next_run_at?.toISOString() ?? null,
    lastRunAt: row.last_run_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString()
  }
}

export function mapJob(row: CrawlJobRow) {
  return {
    id: row.id,
    kbId: row.kb_id,
    targetId: row.target_id,
    status: row.status,
    stats: row.stats,
    error: row.error,
    createdAt: row.created_at.toISOString(),
    startedAt: row.started_at?.toISOString() ?? null,
    finishedAt: row.finished_at?.toISOString() ?? null
  }
}

export async function listTargets(kbId: string, limit = 50, offset = 0) {
  const [result, count] = await Promise.all([
    adminQuery<CrawlTargetRow>(
      `SELECT * FROM crawl_targets WHERE kb_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
      [kbId, limit, offset]
    ),
    adminQuery<{ count: string }>(
      `SELECT count(*)::text AS count FROM crawl_targets WHERE kb_id = $1`,
      [kbId]
    )
  ])
  return { items: result.rows.map(mapTarget), total: Number(count.rows[0]?.count ?? 0) }
}

export async function createTarget(
  kb: Kb,
  user: UserRow,
  name: string,
  recipe: CrawlRecipe,
  scheduleMinutes?: number | null
) {
  const id = randomUUID()
  const result = await adminQuery<CrawlTargetRow>(
    `INSERT INTO crawl_targets (id, kb_id, name, recipe, schedule_minutes, next_run_at, created_by)
     VALUES ($1, $2, $3, $4::jsonb, $5, CASE WHEN $5::int IS NULL THEN NULL ELSE now() + make_interval(mins => $5) END, $6)
     RETURNING *`,
    [id, kb.id, name, JSON.stringify(recipe), scheduleMinutes ?? null, user.id]
  )
  return mapTarget(result.rows[0]!)
}

export async function updateTarget(
  kbId: string,
  targetId: string,
  input: { enabled?: boolean; scheduleMinutes?: number | null }
) {
  const result = await adminQuery<CrawlTargetRow>(
    `UPDATE crawl_targets SET
       enabled = COALESCE($3, enabled),
       schedule_minutes = CASE WHEN $4::boolean THEN $5::int ELSE schedule_minutes END,
       next_run_at = CASE
         WHEN $4::boolean AND $5::int IS NOT NULL THEN now() + make_interval(mins => $5)
         WHEN $4::boolean THEN NULL
         ELSE next_run_at
       END,
       updated_at = now()
     WHERE id = $1 AND kb_id = $2
     RETURNING *`,
    [
      targetId,
      kbId,
      input.enabled ?? null,
      input.scheduleMinutes !== undefined,
      input.scheduleMinutes ?? null
    ]
  )
  const row = result.rows[0]
  if (!row) apiError('NOT_FOUND', '爬取目标不存在', 404)
  return mapTarget(row)
}

export async function listJobs(kbId: string, limit = 50, offset = 0) {
  const [result, count] = await Promise.all([
    adminQuery<CrawlJobRow>(
      `SELECT * FROM crawl_jobs WHERE kb_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
      [kbId, limit, offset]
    ),
    adminQuery<{ count: string }>(
      `SELECT count(*)::text AS count FROM crawl_jobs WHERE kb_id = $1`,
      [kbId]
    )
  ])
  return { items: result.rows.map(mapJob), total: Number(count.rows[0]?.count ?? 0) }
}

export async function createJob(kb: Kb, user: UserRow, targetId: string) {
  const target = await adminQuery<CrawlTargetRow>(
    `SELECT * FROM crawl_targets WHERE id = $1 AND kb_id = $2`,
    [targetId, kb.id]
  )
  const row = target.rows[0]
  if (!row) apiError('NOT_FOUND', '爬取目标不存在', 404)

  const id = randomUUID()
  const result = await adminQuery<CrawlJobRow>(
    `INSERT INTO crawl_jobs (id, kb_id, target_id, status, created_by)
     VALUES ($1, $2, $3, 'queued', $4)
     RETURNING *`,
    [id, kb.id, targetId, user.id]
  )
  await redis.xadd(
    'kbqa:crawl:jobs',
    'MAXLEN',
    '~',
    '1000',
    '*',
    'data',
    JSON.stringify({ jobId: id })
  )
  return mapJob(result.rows[0]!)
}

export async function getJob(jobId: string): Promise<CrawlJobRow> {
  const result = await adminQuery<CrawlJobRow>(`SELECT * FROM crawl_jobs WHERE id = $1`, [jobId])
  const row = result.rows[0]
  if (!row) apiError('NOT_FOUND', '爬取任务不存在', 404)
  return row
}

export async function requireJobAccess(user: UserRow, jobId: string): Promise<CrawlJobRow> {
  const row = await getJob(jobId)
  await getKbForUser(user, row.kb_id)
  return row
}

export async function cancelJob(jobId: string): Promise<void> {
  await adminQuery(
    `UPDATE crawl_jobs SET status = 'cancelling' WHERE id = $1 AND status IN ('queued','running','waiting_input','paused')`,
    [jobId]
  )
  await redis.xadd(
    `kbqa:crawl:input:${jobId}`,
    'MAXLEN',
    '~',
    '500',
    '*',
    'data',
    JSON.stringify({ type: 'job.cancel' })
  )
}

export async function issueWsTicket(job: CrawlJobRow): Promise<string> {
  const ticket = randomBytes(24).toString('base64url')
  await redis.set(
    `kbqa:ws-ticket:${ticket}`,
    JSON.stringify({ kbId: job.kb_id, jobId: job.id }),
    'EX',
    120
  )
  return ticket
}

export async function sendJobInput(jobId: string, input: CrawlInput): Promise<void> {
  await redis.xadd(
    `kbqa:crawl:input:${jobId}`,
    'MAXLEN',
    '~',
    '500',
    '*',
    'data',
    JSON.stringify(input)
  )
}

export function artifactsRoot(): string {
  return resolve(env('ARTIFACTS_DIR', './data/artifacts'))
}

export function artifactPath(relative: string): string | null {
  const root = artifactsRoot()
  const target = resolve(root, relative)
  if (!target.startsWith(root + sep) && target !== root) return null
  if (!existsSync(target)) return null
  return target
}

export function contentTypeFor(filePath: string): string {
  const ext = extname(filePath).toLowerCase()
  const types: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.pdf': 'application/pdf',
    '.html': 'text/html; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.json': 'application/json'
  }
  return types[ext] ?? 'application/octet-stream'
}
