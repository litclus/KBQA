import { HttpCode, Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import {
  crawlRecipeSchema,
  updateCrawlTargetInputSchema,
  type CrawlRecipe
} from '@kbqa/shared'
import { z } from 'zod'
import { pageMeta, pagination } from '../../../server/utils/core/http'
import { parseInput } from '../../../server/utils/core/validate'
import { audit } from '../../../server/utils/ops/audit'
import {
  createJob,
  createTarget,
  listJobs,
  listTargets,
  updateTarget
} from '../../../server/utils/knowledge/crawl'
import { requireKbRole } from '../../../server/utils/knowledge/kb'
import { assertSameOrigin, clientIp, type UserRow } from '../../../server/utils/security/auth'
import { SessionGuard, CurrentUser } from '../../common/auth'

const createJobSchema = z.object({ targetId: z.string().uuid() })

const createTargetSchema = z.object({
  name: z.string().min(1).max(120),
  recipe: crawlRecipeSchema,
  scheduleMinutes: z.number().int().min(1).max(10080).nullable().optional()
})

@Controller('kbs/:id')
export class KbCrawlController {
  @Get('crawl-jobs')
  @UseGuards(SessionGuard)
  async crawlJobs(
    @CurrentUser() user: UserRow,
    @Param('id') kbId: string,
    @Query() query: Record<string, unknown>
  ) {
    const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
    const { limit, offset } = pagination(query)
    const { items, total } = await listJobs(kb.id, limit, offset)
    return { jobs: items, pagination: pageMeta(total, limit, offset) }
  }

  @Post('crawl-jobs')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  async startCrawlJob(
    @Req() req: Request,
    @CurrentUser() user: UserRow,
    @Param('id') kbId: string,
    @Body() body: unknown
  ) {
    assertSameOrigin(req)
    const kb = await requireKbRole(user, kbId, ['owner', 'editor'])
    const input = parseInput(createJobSchema, body)
    const job = await createJob(kb, user, input.targetId)
    await audit({
      userId: user.id,
      kbId: kb.id,
      action: 'crawl.start',
      detail: { jobId: job.id, targetId: input.targetId },
      ip: clientIp(req)
    })
    return { job }
  }

  @Get('crawl-targets')
  @UseGuards(SessionGuard)
  async crawlTargets(
    @CurrentUser() user: UserRow,
    @Param('id') kbId: string,
    @Query() query: Record<string, unknown>
  ) {
    const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
    const { limit, offset } = pagination(query)
    const { items, total } = await listTargets(kb.id, limit, offset)
    return { targets: items, pagination: pageMeta(total, limit, offset) }
  }

  @Post('crawl-targets')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  async createCrawlTarget(
    @Req() req: Request,
    @CurrentUser() user: UserRow,
    @Param('id') kbId: string,
    @Body() body: unknown
  ) {
    assertSameOrigin(req)
    const kb = await requireKbRole(user, kbId, ['owner', 'editor'])
    const input = parseInput(createTargetSchema, body)
    return {
      target: await createTarget(
        kb,
        user,
        input.name,
        input.recipe as CrawlRecipe,
        input.scheduleMinutes
      )
    }
  }

  @Patch('crawl-targets/:targetId')
  @UseGuards(SessionGuard)
  async updateCrawlTarget(
    @Req() req: Request,
    @CurrentUser() user: UserRow,
    @Param('id') kbId: string,
    @Param('targetId') targetId: string,
    @Body() body: unknown
  ) {
    assertSameOrigin(req)
    const kb = await requireKbRole(user, kbId, ['owner', 'editor'])
    const input = parseInput(updateCrawlTargetInputSchema, body ?? {})
    const target = await updateTarget(kb.id, targetId, input)
    await audit({
      userId: user.id,
      kbId: kb.id,
      action: 'crawl.target.update',
      detail: { targetId, ...input },
      ip: clientIp(req)
    })
    return { target }
  }
}
