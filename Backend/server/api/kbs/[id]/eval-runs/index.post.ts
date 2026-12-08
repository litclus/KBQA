import { evalRunSettingsSchema } from '@kbqa/shared'
import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { z } from 'zod'
import { audit } from '../../../../utils/ops/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../../../utils/security/auth'
import { adminQuery } from '../../../../utils/core/db'
import { apiError, requireRouteParam } from '../../../../utils/core/http'
import { requireKbRole } from '../../../../utils/knowledge/kb'
import { rateLimit, redis } from '../../../../utils/core/redis'
import { parseInput } from '../../../../utils/core/validate'

const inputSchema = z.object({
  k: z.number().int().min(1).max(20).default(5),
  settings: evalRunSettingsSchema.default({})
})

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor'])
  if (!(await rateLimit(`kbqa:rate:eval:${user.id}:${kb.id}`, 5, 60))) {
    apiError('RATE_LIMITED', '评测请求过于频繁', 429)
  }
  const input = parseInput(inputSchema, (await readBody(event)) ?? {})

  const count = await adminQuery<{ count: string }>(
    `SELECT count(*)::text AS count FROM eval_cases WHERE kb_id = $1`,
    [kb.id]
  )
  const total = Number(count.rows[0]?.count ?? 0)
  if (!total) apiError('CONFLICT', '还没有评测用例', 400)

  const inserted = await adminQuery<{ id: string; created_at: Date }>(
    `INSERT INTO eval_runs (kb_id, created_by, k, total, hit_at_k, detail, status, progress, settings)
     VALUES ($1,$2,$3,$4,0,'[]'::jsonb,'queued',0,$5::jsonb)
     RETURNING id, created_at`,
    [kb.id, user.id, input.k, total, JSON.stringify(input.settings)]
  )
  const runId = inserted.rows[0]!.id
  await redis.xadd(
    'kbqa:eval:jobs',
    'MAXLEN',
    '~',
    '500',
    '*',
    'data',
    JSON.stringify({ runId, kbId: kb.id, k: input.k, settings: input.settings })
  )
  await audit({
    userId: user.id,
    kbId: kb.id,
    action: 'eval.enqueue',
    detail: { runId, total, k: input.k, settings: input.settings },
    ip: clientIp(event)
  })
  setResponseStatus(event, 202)
  return {
    run: {
      id: runId,
      k: input.k,
      total,
      progress: 0,
      hitAtK: 0,
      hitRate: 0,
      status: 'queued',
      error: null,
      settings: input.settings,
      detail: [],
      createdAt: inserted.rows[0]!.created_at.toISOString()
    }
  }
})
