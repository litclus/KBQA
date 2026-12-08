import { evalRunSettingsSchema, type EvalRunSettings } from '@kbqa/shared'
import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { z } from 'zod'
import { audit } from '../../../../utils/ops/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../../../utils/security/auth'
import { adminQuery } from '../../../../utils/core/db'
import { apiError, requireRouteParam } from '../../../../utils/core/http'
import { requireKbRole } from '../../../../utils/knowledge/kb'
import { rateLimit, redis } from '../../../../utils/core/redis'
import { parseInput } from '../../../../utils/core/validate'

const configSchema = z.object({
  label: z.string().max(40).optional(),
  settings: evalRunSettingsSchema
})

const inputSchema = z.object({
  k: z.number().int().min(1).max(20).default(5),
  configs: z.array(configSchema).min(1).max(8).optional()
})

const DEFAULT_CONFIGS: Array<{ label: string; settings: EvalRunSettings }> = [
  { label: 'rerank-on', settings: { rerankEnabled: true } },
  { label: 'rerank-off', settings: { rerankEnabled: false } },
  { label: 'topk-12', settings: { topK: 12 } },
  { label: 'candidates-80', settings: { candidateLimit: 80 } }
]

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor'])
  if (!(await rateLimit(`kbqa:rate:eval-sweep:${user.id}:${kb.id}`, 1, 120))) {
    apiError('RATE_LIMITED', '策略扫描过于频繁，请稍后再试', 429)
  }
  const input = parseInput(inputSchema, (await readBody(event)) ?? {})

  const count = await adminQuery<{ count: string }>(
    `SELECT count(*)::text AS count FROM eval_cases WHERE kb_id = $1`,
    [kb.id]
  )
  const total = Number(count.rows[0]?.count ?? 0)
  if (!total) apiError('CONFLICT', '还没有评测用例', 400)

  const configs = input.configs ?? DEFAULT_CONFIGS
  const runs = []
  for (const config of configs) {
    const inserted = await adminQuery<{ id: string; created_at: Date }>(
      `INSERT INTO eval_runs (kb_id, created_by, k, total, hit_at_k, detail, status, progress, settings)
       VALUES ($1,$2,$3,$4,0,'[]'::jsonb,'queued',0,$5::jsonb)
       RETURNING id, created_at`,
      [kb.id, user.id, input.k, total, JSON.stringify(config.settings)]
    )
    const row = inserted.rows[0]!
    await redis.xadd(
      'kbqa:eval:jobs',
      'MAXLEN',
      '~',
      '500',
      '*',
      'data',
      JSON.stringify({
        runId: row.id,
        kbId: kb.id,
        k: input.k,
        settings: config.settings
      })
    )
    runs.push({
      id: row.id,
      label: config.label ?? null,
      k: input.k,
      total,
      progress: 0,
      hitAtK: 0,
      hitRate: 0,
      status: 'queued',
      error: null,
      settings: config.settings,
      detail: [],
      createdAt: row.created_at.toISOString()
    })
  }

  await audit({
    userId: user.id,
    kbId: kb.id,
    action: 'eval.sweep',
    detail: { total, k: input.k, runs: runs.map((run) => ({ id: run.id, label: run.label })) },
    ip: clientIp(event)
  })
  setResponseStatus(event, 202)
  return { runs }
})
