import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards
} from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'
import { adminQuery } from '../../../server/utils/core/db'
import { apiError, pageMeta, pagination } from '../../../server/utils/core/http'
import { metricsSnapshot } from '../../../server/utils/core/metrics'
import { redis } from '../../../server/utils/core/redis'
import { parseInput } from '../../../server/utils/core/validate'
import { env } from '../../../server/utils/config/env'
import {
  listProviders,
  updateProvider,
  type ProviderName
} from '../../../server/utils/config/providers'
import { reconcileKbDatabase } from '../../../server/utils/knowledge/reconcile'
import { computeAlerts } from '../../../server/utils/ops/alerts'
import { audit } from '../../../server/utils/ops/audit'
import {
  assertSameOrigin,
  clientIp,
  type UserRow
} from '../../../server/utils/security/auth'
import { AdminGuard, CurrentUser } from '../../common/auth'

interface AuditRow {
  id: string
  action: string
  detail: unknown
  ip: string | null
  created_at: Date
  username: string | null
  kb_name: string | null
}

interface MetricSampleRow {
  created_at: Date
  metrics: Record<string, unknown>
}

const providerInputSchema = z.object({
  apiKey: z.string().max(300).nullable().optional(),
  baseUrl: z.string().max(300).optional(),
  model: z.string().max(120).optional(),
  voice: z.string().max(40).optional(),
  session: z.string().max(120).optional()
})

const SUPPORTED_PROVIDERS: ProviderName[] = ['completions', 'tts']

function downsample<T>(rows: T[], max: number): T[] {
  if (rows.length <= max) return rows
  const step = (rows.length - 1) / (max - 1)
  return Array.from({ length: max }, (_, index) => rows[Math.round(index * step)]!)
}

async function check(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3000) })
    return response.ok
  } catch {
    return false
  }
}

async function pending(stream: string, group: string): Promise<number> {
  try {
    const result = (await redis.xpending(stream, group)) as unknown
    return Array.isArray(result) ? Number(result[0] ?? 0) : 0
  } catch {
    return 0
  }
}

@Controller('admin')
@UseGuards(AdminGuard)
export class AdminController {
  @Get('alerts')
  alerts() {
    return computeAlerts()
  }

  @Get('audit')
  async audit(@Query() query: Record<string, unknown>) {
    const { limit, offset } = pagination(query)
    const [result, count] = await Promise.all([
      adminQuery<AuditRow>(
        `SELECT a.id, a.action, a.detail, a.ip, a.created_at,
                u.username, kb.name AS kb_name
           FROM audit_logs a
           LEFT JOIN users u ON u.id = a.user_id
           LEFT JOIN kbs kb ON kb.id = a.kb_id
          ORDER BY a.created_at DESC
          LIMIT $1 OFFSET $2`,
        [limit, offset]
      ),
      adminQuery<{ count: string }>(`SELECT count(*)::text AS count FROM audit_logs`)
    ])
    const total = Number(count.rows[0]?.count ?? 0)
    return {
      logs: result.rows.map((row) => ({
        id: row.id,
        action: row.action,
        detail: row.detail,
        ip: row.ip,
        username: row.username,
        kbName: row.kb_name,
        createdAt: row.created_at.toISOString()
      })),
      pagination: pageMeta(total, limit, offset)
    }
  }

  @Get('metrics/history')
  async metricsHistory(@Query() query: Record<string, unknown>) {
    const hours = Math.min(168, Math.max(1, Number(query.hours ?? 24) || 24))
    const max = Math.min(1000, Math.max(10, Number(query.limit ?? 240) || 240))

    const result = await adminQuery<MetricSampleRow>(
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
  }

  @Get('providers')
  async providers() {
    return { providers: await listProviders() }
  }

  @Put('providers/:provider')
  async updateProvider(
    @Req() req: Request,
    @Param('provider') provider: string,
    @Body() body: unknown,
    @CurrentUser() user: UserRow
  ) {
    assertSameOrigin(req)
    if (!SUPPORTED_PROVIDERS.includes(provider as ProviderName)) {
      apiError('VALIDATION_FAILED', '不支持的 provider', 400)
    }
    const input = parseInput(providerInputSchema, body ?? {})
    const providerConfig = await updateProvider(provider as ProviderName, input)
    await audit({
      userId: user.id,
      action: 'admin.provider.update',
      detail: {
        provider,
        hasApiKey: providerConfig.hasApiKey,
        baseUrl: providerConfig.baseUrl,
        model: providerConfig.model,
        voice: providerConfig.voice
      },
      ip: clientIp(req)
    })
    return { provider: providerConfig }
  }

  @Post('reconcile')
  @HttpCode(200)
  async reconcile(@Req() req: Request) {
    assertSameOrigin(req)
    return await reconcileKbDatabase()
  }

  @Get('system')
  async system() {
    const [models, parser, counts, crawlQueue, ingestQueue, crawlDlq, ingestDlq, states] =
      await Promise.all([
        check(env('MODELS_HEALTH_URL', 'http://models:8000/healthz')),
        check(`${env('PARSER_URL', 'http://parser:8001').replace(/\/$/, '')}/healthz`),
        adminQuery<{
          users: string
          kbs: string
          jobs: string
          running: string
          states: string
        }>(
          `SELECT
             (SELECT count(*)::text FROM users) AS users,
             (SELECT count(*)::text FROM kbs WHERE status = 'active') AS kbs,
             (SELECT count(*)::text FROM crawl_jobs) AS jobs,
             (SELECT count(*)::text FROM crawl_jobs WHERE status IN ('running','waiting_input')) AS running,
             (SELECT count(*)::text FROM crawl_states) AS states`
        ),
        pending('kbqa:crawl:jobs', 'crawl-workers'),
        pending('kbqa:ingest:jobs', 'ingest-workers'),
        redis.xlen('kbqa:crawl:dlq').catch(() => -1),
        redis.xlen('kbqa:ingest:dlq').catch(() => -1),
        redis.get('kbqa:kb-version:global').catch(() => null)
      ])

    return {
      health: { models, parser },
      queues: {
        crawl: crawlQueue,
        ingest: ingestQueue,
        crawlDlq,
        ingestDlq
      },
      counts: {
        users: Number(counts.rows[0]?.users ?? 0),
        kbs: Number(counts.rows[0]?.kbs ?? 0),
        jobs: Number(counts.rows[0]?.jobs ?? 0),
        runningJobs: Number(counts.rows[0]?.running ?? 0),
        storageStates: Number(counts.rows[0]?.states ?? 0)
      },
      flags: {
        cache: env('CACHE_ENABLED', 'true') !== 'false',
        rerank: env('RERANK_ENABLED', 'true') !== 'false',
        analysis: env('ANALYSIS_ENABLED', 'true') !== 'false'
      },
      metrics: metricsSnapshot(),
      time: new Date().toISOString()
    }
  }
}
