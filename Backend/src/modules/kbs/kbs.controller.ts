import { createHash } from 'node:crypto'
import { HttpCode,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards
} from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'
import {
  addKbMemberInputSchema,
  createKbInputSchema,
  kbRoleSchema,
  kbSettingsSchema
} from '@kbqa/shared'
import { audit } from '../../../server/utils/ops/audit'
import { adminQuery, appPool, withKb } from '../../../server/utils/core/db'
import { apiError, pageMeta, pagination } from '../../../server/utils/core/http'
import { parseInput } from '../../../server/utils/core/validate'
import { getJson, getKbVersion, rateLimit, redis, setJson } from '../../../server/utils/core/redis'
import { env, intEnv } from '../../../server/utils/config/env'
import { assertSameOrigin, clientIp, type UserRow } from '../../../server/utils/security/auth'
import {
  createKb,
  dropKb,
  getKbForUser,
  kbContext,
  listKbs,
  requireKbRole
} from '../../../server/utils/knowledge/kb'
import { embedQuery, rerank, searchKb } from '../../../server/utils/knowledge/rag'
import { SessionGuard, CurrentUser } from '../../common/auth'

const searchInputSchema = z.object({ query: z.string().min(1).max(2000) })

const memberRoleInputSchema = z.object({ role: kbRoleSchema })

@Controller('kbs')
@UseGuards(SessionGuard)
export class KbsController {
  @Get()
  async list(@CurrentUser() user: UserRow) {
    return { kbs: await listKbs(user) }
  }

  @Post()
  @HttpCode(200)
  async create(@Req() req: Request, @Body() body: unknown, @CurrentUser() user: UserRow) {
    assertSameOrigin(req)
    if (user.api_key_id) {
      apiError('FORBIDDEN', 'API Key 不能创建知识库', 403)
    }
    const input = parseInput(createKbInputSchema, body)
    const kb = await createKb(user, input)
    await audit({
      userId: user.id,
      kbId: kb.id,
      action: 'kb.create',
      detail: { name: kb.name },
      ip: clientIp(req)
    })
    return { kb }
  }

  @Get(':id')
  async get(@CurrentUser() user: UserRow, @Param('id') id: string) {
    return { kb: await getKbForUser(user, id) }
  }

  @Delete(':id')
  async remove(@Req() req: Request, @CurrentUser() user: UserRow, @Param('id') id: string) {
    assertSameOrigin(req)
    const kb = await requireKbRole(user, id, ['owner'])
    await audit({
      userId: user.id,
      kbId: kb.id,
      action: 'kb.delete',
      detail: { name: kb.name, schema: kb.schemaName },
      ip: clientIp(req)
    })
    await dropKb(id)
    return { ok: true }
  }

  @Patch(':id/settings')
  async updateSettings(
    @Req() req: Request,
    @Body() body: unknown,
    @CurrentUser() user: UserRow,
    @Param('id') id: string
  ) {
    assertSameOrigin(req)
    const kb = await requireKbRole(user, id, ['owner'])
    const settings = parseInput(kbSettingsSchema, body)

    await adminQuery(
      `UPDATE kbs SET settings = settings || $2::jsonb, updated_at = now() WHERE id = $1`,
      [kb.id, JSON.stringify(settings)]
    )
    await redis.incr(`kbqa:kb-version:${kb.id}`)
    await audit({
      userId: user.id,
      kbId: kb.id,
      action: 'kb.settings.update',
      detail: settings,
      ip: clientIp(req)
    })
    return { kb: await getKbForUser(user, kb.id) }
  }

  @Get(':id/documents')
  async documents(
    @CurrentUser() user: UserRow,
    @Param('id') kbId: string,
    @Query() query: unknown
  ) {
    if (!kbId) return { documents: [], pagination: pageMeta(0, 0, 0) }
    const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
    const { limit, offset } = pagination(query)

    const [result, count] = await withKb(kbContext(kb), (client) =>
      Promise.all([
        client.query(
          `SELECT d.id, d.title, d.source_type, d.source_url, d.file_path, d.status,
                  d.version, d.content_hash, d.created_at, d.updated_at,
                  (SELECT count(*)::int FROM sections s WHERE s.document_id = d.id) AS section_count,
                  (SELECT count(*)::int FROM chunks c WHERE c.document_id = d.id) AS chunk_count
             FROM documents d
            ORDER BY d.updated_at DESC
            LIMIT $1 OFFSET $2`,
          [limit, offset]
        ),
        client.query<{ count: string }>(`SELECT count(*)::text AS count FROM documents`)
      ])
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
      })),
      pagination: pageMeta(Number(count.rows[0]?.count ?? 0), limit, offset)
    }
  }

  @Post(':id/search')
  @HttpCode(200)
  async search(
    @Req() req: Request,
    @Body() body: unknown,
    @CurrentUser() user: UserRow,
    @Param('id') kbId: string
  ) {
    assertSameOrigin(req)
    const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
    if (!(await rateLimit(`kbqa:rate:search:${user.id}:${kb.id}`, 60, 60))) {
      apiError('RATE_LIMITED', '检索请求过于频繁', 429)
    }
    const input = parseInput(searchInputSchema, body)
    const cacheEnabled = kb.settings?.cacheEnabled ?? env('CACHE_ENABLED', 'true') !== 'false'
    const cacheKey = cacheEnabled
      ? `kbqa:search:${kb.id}:${await getKbVersion(kb.id)}:${env('CACHE_VERSION', '1')}:${createHash(
          'sha1'
        )
          .update(input.query.trim().toLowerCase())
          .digest('hex')}`
      : ''
    if (cacheKey) {
      const cached = await getJson<{
        elapsedMs: number
        candidates: number
        hits: Array<Record<string, unknown>>
      }>(cacheKey).catch(() => null)
      if (cached) return { ...cached, query: input.query, cached: true }
    }

    const started = performance.now()
    const vector = await embedQuery(input.query)
    const candidates = await searchKb(kb, input.query, vector)
    const hits = await rerank(
      input.query,
      candidates,
      kb.settings?.rerankEnabled,
      kb.settings?.topK
    )
    const payload = {
      query: input.query,
      elapsedMs: Math.round(performance.now() - started),
      candidates: candidates.length,
      hits: hits.map((hit) => ({
        ...hit,
        content: hit.content.slice(0, 1000)
      }))
    }
    if (cacheKey) {
      await setJson(cacheKey, payload, intEnv('RETRIEVAL_CACHE_TTL', 300)).catch(() => undefined)
    }
    return { ...payload, cached: false }
  }

  @Get(':id/members')
  async members(@CurrentUser() user: UserRow, @Param('id') kbId: string, @Query() query: unknown) {
    const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
    const { limit, offset } = pagination(query)
    const [result, count] = await Promise.all([
      appPool.query(
        `SELECT u.id, u.username, u.email, m.role
           FROM kb_members m
           JOIN users u ON u.id = m.user_id
          WHERE m.kb_id = $1
          ORDER BY m.role, u.username
          LIMIT $2 OFFSET $3`,
        [kb.id, limit, offset]
      ),
      appPool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM kb_members WHERE kb_id = $1`,
        [kb.id]
      )
    ])
    return {
      members: result.rows.map((row) => ({
        userId: row.id,
        username: row.username,
        email: row.email,
        role: row.role
      })),
      pagination: pageMeta(Number(count.rows[0]?.count ?? 0), limit, offset)
    }
  }

  @Post(':id/members')
  @HttpCode(200)
  async addMember(
    @Req() req: Request,
    @Body() body: unknown,
    @CurrentUser() user: UserRow,
    @Param('id') kbId: string
  ) {
    assertSameOrigin(req)
    const kb = await requireKbRole(user, kbId, ['owner'])
    const input = parseInput(addKbMemberInputSchema, body)

    const found = await appPool.query(
      `SELECT id, username FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($1) LIMIT 1`,
      [input.username]
    )
    const target = found.rows[0]
    if (!target) apiError('NOT_FOUND', '用户不存在', 404)

    await appPool.query(
      `INSERT INTO kb_members (kb_id, user_id, role) VALUES ($1,$2,$3)
       ON CONFLICT (kb_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [kb.id, target.id, input.role]
    )
    await audit({
      userId: user.id,
      kbId: kb.id,
      action: 'kb.member.upsert',
      detail: { target: target.username, role: input.role },
      ip: clientIp(req)
    })
    return { ok: true, member: { userId: target.id, username: target.username, role: input.role } }
  }

  @Patch(':id/members/:userId')
  async updateMemberRole(
    @Req() req: Request,
    @Body() body: unknown,
    @CurrentUser() user: UserRow,
    @Param('id') kbId: string,
    @Param('userId') userId: string
  ) {
    assertSameOrigin(req)
    const kb = await requireKbRole(user, kbId, ['owner'])
    const input = parseInput(memberRoleInputSchema, body)

    if (input.role !== 'owner') {
      const owners = await appPool.query<{ count: string; role: string | null }>(
        `SELECT count(*) FILTER (WHERE role = 'owner')::text AS count,
                (SELECT role FROM kb_members WHERE kb_id = $1 AND user_id = $2) AS role
           FROM kb_members WHERE kb_id = $1`,
        [kb.id, userId]
      )
      if (owners.rows[0]?.role === 'owner' && Number(owners.rows[0]?.count ?? 0) <= 1) {
        apiError('CONFLICT', '知识库至少需要一个 owner', 409)
      }
    }

    const result = await appPool.query(
      `UPDATE kb_members SET role = $3 WHERE kb_id = $1 AND user_id = $2 RETURNING user_id, role`,
      [kb.id, userId, input.role]
    )
    if (!result.rowCount) apiError('NOT_FOUND', '成员不存在', 404)
    await audit({
      userId: user.id,
      kbId: kb.id,
      action: 'kb.member.role',
      detail: { target: userId, role: input.role },
      ip: clientIp(req)
    })
    return { ok: true }
  }

  @Delete(':id/members/:userId')
  async removeMember(
    @Req() req: Request,
    @CurrentUser() user: UserRow,
    @Param('id') kbId: string,
    @Param('userId') userId: string
  ) {
    assertSameOrigin(req)
    const kb = await requireKbRole(user, kbId, ['owner'])

    const target = await appPool.query(
      `SELECT role FROM kb_members WHERE kb_id = $1 AND user_id = $2`,
      [kb.id, userId]
    )
    if (!target.rowCount) apiError('NOT_FOUND', '成员不存在', 404)
    if (target.rows[0].role === 'owner') {
      const owners = await appPool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM kb_members WHERE kb_id = $1 AND role = 'owner'`,
        [kb.id]
      )
      if (Number(owners.rows[0]?.count ?? 0) <= 1) {
        apiError('CONFLICT', '知识库至少需要一个 owner', 409)
      }
    }

    await appPool.query(`DELETE FROM kb_members WHERE kb_id = $1 AND user_id = $2`, [kb.id, userId])
    await audit({
      userId: user.id,
      kbId: kb.id,
      action: 'kb.member.remove',
      detail: { target: userId },
      ip: clientIp(req)
    })
    return { ok: true }
  }
}
