import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards
} from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'
import { evalRunSettingsSchema, type EvalRunSettings } from '@kbqa/shared'
import { audit } from '../../../server/utils/ops/audit'
import { adminQuery } from '../../../server/utils/core/db'
import { apiError, pageMeta, paginated, pagination } from '../../../server/utils/core/http'
import { rateLimit, redis } from '../../../server/utils/core/redis'
import { parseInput } from '../../../server/utils/core/validate'
import { requireKbRole } from '../../../server/utils/knowledge/kb'
import { compareEvalDetails, type EvalDetailItem } from '../../../server/utils/knowledge/eval'
import { assertSameOrigin, clientIp, type UserRow } from '../../../server/utils/security/auth'
import { SessionGuard, CurrentUser } from '../../common/auth'

const caseInputSchema = z
  .object({
    question: z.string().min(1).max(1000),
    expectedUrl: z.string().url().optional(),
    expectedTitle: z.string().max(300).optional()
  })
  .refine((value) => value.expectedUrl || value.expectedTitle, {
    message: '至少填写 expectedUrl 或 expectedTitle'
  })

const runInputSchema = z.object({
  k: z.number().int().min(1).max(20).default(5),
  settings: evalRunSettingsSchema.default({})
})

const sweepConfigSchema = z.object({
  label: z.string().max(40).optional(),
  settings: evalRunSettingsSchema
})

const sweepInputSchema = z.object({
  k: z.number().int().min(1).max(20).default(5),
  configs: z.array(sweepConfigSchema).min(1).max(8).optional()
})

const DEFAULT_CONFIGS: Array<{ label: string; settings: EvalRunSettings }> = [
  { label: 'rerank-on', settings: { rerankEnabled: true } },
  { label: 'rerank-off', settings: { rerankEnabled: false } },
  { label: 'topk-12', settings: { topK: 12 } },
  { label: 'candidates-80', settings: { candidateLimit: 80 } }
]

interface CaseRow {
  id: string
  question: string
  expected_url: string | null
  expected_title: string | null
  created_at: Date
}

interface RunRow {
  id: string
  k: number
  total: number
  hit_at_k: number
  progress: number
  status: string
  error: string | null
  detail: EvalDetailItem[]
  settings: Record<string, unknown> | null
  created_at: Date
}

interface CompareRunRow {
  id: string
  k: number
  status: string
  detail: EvalDetailItem[]
  settings: Record<string, unknown> | null
  created_at: Date
}

interface RecommendationRunRow {
  id: string
  k: number
  total: number
  hit_at_k: number
  settings: Record<string, unknown>
  created_at: Date
}

function recommendationScore(row: RecommendationRunRow): number {
  return row.total ? row.hit_at_k / row.total : 0
}

function recommendationTieBreak(row: RecommendationRunRow): number {
  const topK = Number(row.settings.topK ?? 30)
  const candidates = Number(row.settings.candidateLimit ?? 100)
  return topK * 1000 + candidates
}

@Controller('kbs/:id')
export class EvalController {
  @Get('eval-cases')
  @UseGuards(SessionGuard)
  async listCases(
    @Param('id') kbId: string,
    @Query() query: unknown,
    @CurrentUser() user: UserRow
  ) {
    if (!kbId) return { cases: [], pagination: pageMeta(0, 0, 0) }
    const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
    const { limit, offset } = pagination(query)
    const [result, count] = await Promise.all([
      adminQuery<CaseRow>(
        `SELECT id, question, expected_url, expected_title, created_at
           FROM eval_cases WHERE kb_id = $1
          ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
        [kb.id, limit, offset]
      ),
      adminQuery<{ count: string }>(
        `SELECT count(*)::text AS count FROM eval_cases WHERE kb_id = $1`,
        [kb.id]
      )
    ])
    return {
      cases: result.rows.map((row) => ({
        id: row.id,
        question: row.question,
        expectedUrl: row.expected_url,
        expectedTitle: row.expected_title,
        createdAt: row.created_at.toISOString()
      })),
      pagination: pageMeta(Number(count.rows[0]?.count ?? 0), limit, offset)
    }
  }

  @Post('eval-cases')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  async createCase(
    @Req() req: Request,
    @Param('id') kbId: string,
    @Body() body: unknown,
    @CurrentUser() user: UserRow
  ) {
    assertSameOrigin(req)
    const kb = await requireKbRole(user, kbId, ['owner', 'editor'])
    const input = parseInput(caseInputSchema, body)
    const result = await adminQuery<CaseRow>(
      `INSERT INTO eval_cases (kb_id, question, expected_url, expected_title, created_by)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING id, question, expected_url, expected_title, created_at`,
      [kb.id, input.question, input.expectedUrl ?? null, input.expectedTitle ?? null, user.id]
    )
    await audit({
      userId: user.id,
      kbId: kb.id,
      action: 'eval.case.create',
      detail: { question: input.question },
      ip: clientIp(req)
    })
    const row = result.rows[0]!
    return {
      case: {
        id: row.id,
        question: row.question,
        expectedUrl: row.expected_url,
        expectedTitle: row.expected_title,
        createdAt: row.created_at.toISOString()
      }
    }
  }

  @Delete('eval-cases/:caseId')
  @UseGuards(SessionGuard)
  async deleteCase(
    @Req() req: Request,
    @Param('id') kbId: string,
    @Param('caseId') caseId: string,
    @CurrentUser() user: UserRow
  ) {
    assertSameOrigin(req)
    const kb = await requireKbRole(user, kbId, ['owner', 'editor'])
    await adminQuery(`DELETE FROM eval_cases WHERE id = $1 AND kb_id = $2`, [caseId, kb.id])
    return { ok: true }
  }

  @Get('eval-runs')
  @UseGuards(SessionGuard)
  async listRuns(
    @Param('id') kbId: string,
    @Query() query: unknown,
    @CurrentUser() user: UserRow
  ) {
    if (!kbId) return { runs: [], pagination: { total: 0, limit: 0, offset: 0, hasMore: false } }
    const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
    const { limit, offset } = pagination(query)
    const [runs, count] = await Promise.all([
      adminQuery<RunRow>(
        `SELECT id, k, total, hit_at_k, progress, status, error, detail, settings, created_at
           FROM eval_runs WHERE kb_id = $1
          ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
        [kb.id, limit, offset]
      ),
      adminQuery<{ count: string }>(
        `SELECT count(*)::text AS count FROM eval_runs WHERE kb_id = $1`,
        [kb.id]
      )
    ])
    const items = runs.rows.map((row) => ({
      id: row.id,
      k: row.k,
      total: row.total,
      progress: row.progress,
      hitAtK: row.hit_at_k,
      hitRate: row.total ? row.hit_at_k / row.total : 0,
      status: row.status,
      error: row.error,
      settings: row.settings ?? {},
      detail: row.detail,
      createdAt: row.created_at.toISOString()
    }))
    return {
      runs: items,
      pagination: paginated(items, Number(count.rows[0]?.count ?? 0), limit, offset).pagination
    }
  }

  @Post('eval-runs')
  @HttpCode(202)
  @UseGuards(SessionGuard)
  async createRun(
    @Req() req: Request,
    @Param('id') kbId: string,
    @Body() body: unknown,
    @CurrentUser() user: UserRow
  ) {
    assertSameOrigin(req)
    const kb = await requireKbRole(user, kbId, ['owner', 'editor'])
    if (!(await rateLimit(`kbqa:rate:eval:${user.id}:${kb.id}`, 5, 60))) {
      apiError('RATE_LIMITED', '评测请求过于频繁', 429)
    }
    const input = parseInput(runInputSchema, body ?? {})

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
      ip: clientIp(req)
    })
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
  }

  // Declared before the dynamic :runId route so "compare" is not captured as a run id.
  @Get('eval-runs/compare')
  @UseGuards(SessionGuard)
  async compareRuns(
    @Param('id') kbId: string,
    @Query() query: Record<string, unknown>,
    @CurrentUser() user: UserRow
  ) {
    const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])

    const baseId = typeof query.base === 'string' ? query.base : ''
    const targetId = typeof query.target === 'string' ? query.target : ''
    if (!baseId || !targetId) {
      apiError('VALIDATION_FAILED', '需要 base 和 target 两个评测 ID', 400)
    }
    if (baseId === targetId) {
      apiError('VALIDATION_FAILED', 'base 和 target 不能相同', 400)
    }

    const result = await adminQuery<CompareRunRow>(
      `SELECT id, k, status, detail, settings, created_at
         FROM eval_runs
        WHERE kb_id = $1 AND id = ANY($2::uuid[])`,
      [kb.id, [baseId, targetId]]
    )
    const byId = new Map(result.rows.map((row) => [row.id, row]))
    const base = byId.get(baseId)
    const target = byId.get(targetId)
    if (!base || !target) apiError('NOT_FOUND', '评测运行不存在', 404)
    if (base.status !== 'done' || target.status !== 'done') {
      apiError('CONFLICT', '只能对比已完成的评测', 409)
    }

    const comparison = compareEvalDetails(base.detail ?? [], target.detail ?? [])
    return {
      comparison: {
        ...comparison,
        base: {
          ...comparison.base,
          id: base.id,
          k: base.k,
          settings: base.settings ?? {},
          createdAt: base.created_at.toISOString()
        },
        target: {
          ...comparison.target,
          id: target.id,
          k: target.k,
          settings: target.settings ?? {},
          createdAt: target.created_at.toISOString()
        }
      }
    }
  }

  @Get('eval-runs/recommendation')
  @UseGuards(SessionGuard)
  async recommendation(@Param('id') kbId: string, @CurrentUser() user: UserRow) {
    const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])

    const result = await adminQuery<RecommendationRunRow>(
      `SELECT id, k, total, hit_at_k, settings, created_at
         FROM eval_runs
        WHERE kb_id = $1
          AND status = 'done'
          AND total > 0
          AND settings <> '{}'::jsonb
          AND created_at > now() - interval '7 days'
        ORDER BY created_at DESC
        LIMIT 200`,
      [kb.id]
    )
    if (!result.rows.length) return { recommendation: null }

    const best = [...result.rows].sort(
      (a, b) =>
        recommendationScore(b) - recommendationScore(a) ||
        recommendationTieBreak(a) - recommendationTieBreak(b)
    )[0]!
    return {
      recommendation: {
        runId: best.id,
        k: best.k,
        total: best.total,
        hitAtK: best.hit_at_k,
        hitRate: recommendationScore(best),
        settings: best.settings,
        createdAt: best.created_at.toISOString()
      }
    }
  }

  @Post('eval-runs/sweep')
  @HttpCode(202)
  @UseGuards(SessionGuard)
  async sweep(
    @Req() req: Request,
    @Param('id') kbId: string,
    @Body() body: unknown,
    @CurrentUser() user: UserRow
  ) {
    assertSameOrigin(req)
    const kb = await requireKbRole(user, kbId, ['owner', 'editor'])
    if (!(await rateLimit(`kbqa:rate:eval-sweep:${user.id}:${kb.id}`, 1, 120))) {
      apiError('RATE_LIMITED', '策略扫描过于频繁，请稍后再试', 429)
    }
    const input = parseInput(sweepInputSchema, body ?? {})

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
      ip: clientIp(req)
    })
    return { runs }
  }

  @Get('eval-runs/:runId')
  @UseGuards(SessionGuard)
  async getRun(
    @Param('id') kbId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: UserRow
  ) {
    if (!kbId || !runId) apiError('VALIDATION_FAILED', '缺少评测 ID', 400)
    const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
    const result = await adminQuery<RunRow>(
      `SELECT id, k, total, hit_at_k, progress, status, error, detail, settings, created_at
         FROM eval_runs WHERE id = $1 AND kb_id = $2`,
      [runId, kb.id]
    )
    const row = result.rows[0]
    if (!row) apiError('NOT_FOUND', '评测不存在', 404)
    return {
      run: {
        id: row.id,
        k: row.k,
        total: row.total,
        progress: row.progress,
        hitAtK: row.hit_at_k,
        hitRate: row.total ? row.hit_at_k / row.total : 0,
        status: row.status,
        error: row.error,
        settings: row.settings ?? {},
        detail: row.detail,
        createdAt: row.created_at.toISOString()
      }
    }
  }
}
