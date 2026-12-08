import { defineEventHandler, getQuery } from 'h3'
import { requireAdmin } from '../../../utils/security/auth'
import { adminQuery } from '../../../utils/core/db'

interface SampleRow {
  created_at: Date
  metrics: Record<string, unknown>
}

function downsample<T>(rows: T[], max: number): T[] {
  if (rows.length <= max) return rows
  const step = (rows.length - 1) / (max - 1)
  return Array.from({ length: max }, (_, index) => rows[Math.round(index * step)]!)
}

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const query = getQuery(event)
  const hours = Math.min(168, Math.max(1, Number(query.hours ?? 24) || 24))
  const max = Math.min(1000, Math.max(10, Number(query.limit ?? 240) || 240))

  const result = await adminQuery<SampleRow>(
    `SELECT created_at, metrics FROM metric_samples
      WHERE created_at > now() - make_interval(hours => $1)
      ORDER BY created_at ASC
      LIMIT 5000`,
    [hours]
  )
  const samples = downsample(result.rows, max).map((row) => ({
    time: row.created_at.toISOString(),
    ...row.metrics
  }))
  return { samples, hours }
})
