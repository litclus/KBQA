import { randomBytes } from 'node:crypto'
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards
} from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'
import { appPool } from '../../../server/utils/core/db'
import { apiError } from '../../../server/utils/core/http'
import { parseInput } from '../../../server/utils/core/validate'
import { requireKbRole } from '../../../server/utils/knowledge/kb'
import { audit } from '../../../server/utils/ops/audit'
import {
  assertSameOrigin,
  clientIp,
  hashToken,
  type UserRow
} from '../../../server/utils/security/auth'
import { CurrentUser, SessionGuard } from '../../common/auth'

const createKeySchema = z.object({
  name: z.string().min(1).max(80),
  kbId: z.string().uuid().optional(),
  scopes: z.array(z.string().max(40)).max(20).default(['kb:read']),
  expiresInDays: z.number().int().min(1).max(365).optional()
})

@Controller('api-keys')
@UseGuards(SessionGuard)
export class ApiKeysController {
  @Get()
  async list(@CurrentUser() user: UserRow) {
    const result = await appPool.query(
      `SELECT k.id, k.name, k.kb_id, k.scopes, k.last_used_at, k.expires_at, k.created_at,
              kb.name AS kb_name
         FROM api_keys k
         LEFT JOIN kbs kb ON kb.id = k.kb_id
        WHERE k.user_id = $1 AND k.revoked_at IS NULL
        ORDER BY k.created_at DESC`,
      [user.id]
    )
    return {
      keys: result.rows.map((row) => ({
        id: row.id,
        name: row.name,
        kbId: row.kb_id,
        kbName: row.kb_name,
        scopes: row.scopes,
        lastUsedAt: row.last_used_at?.toISOString() ?? null,
        expiresAt: row.expires_at?.toISOString() ?? null,
        createdAt: row.created_at.toISOString()
      }))
    }
  }

  @Post()
  @HttpCode(200)
  async create(
    @Req() req: Request,
    @Body() body: unknown,
    @CurrentUser() user: UserRow
  ) {
    assertSameOrigin(req)
    const input = parseInput(createKeySchema, body)

    if (input.kbId) await requireKbRole(user, input.kbId, ['owner', 'editor'])

    const token = `kbqa_${randomBytes(32).toString('base64url')}`
    const result = await appPool.query(
      `INSERT INTO api_keys (user_id, kb_id, name, key_hash, scopes, expires_at)
       VALUES ($1,$2,$3,$4,$5, CASE WHEN $6::int IS NULL THEN NULL ELSE now() + ($6 || ' days')::interval END)
       RETURNING id, name, kb_id, scopes, expires_at, created_at`,
      [
        user.id,
        input.kbId ?? null,
        input.name,
        hashToken(token),
        input.scopes,
        input.expiresInDays ?? null
      ]
    )
    await audit({
      userId: user.id,
      kbId: input.kbId ?? null,
      action: 'api_key.create',
      detail: { name: input.name, scopes: input.scopes },
      ip: clientIp(req)
    })
    const row = result.rows[0]!
    return {
      key: token,
      record: {
        id: row.id,
        name: row.name,
        kbId: row.kb_id,
        scopes: row.scopes,
        expiresAt: row.expires_at?.toISOString() ?? null,
        createdAt: row.created_at.toISOString()
      }
    }
  }

  @Delete(':id')
  async revoke(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentUser() user: UserRow
  ) {
    assertSameOrigin(req)
    const result = await appPool.query(
      `UPDATE api_keys SET revoked_at = now()
        WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
        RETURNING kb_id, name`,
      [id, user.id]
    )
    if (!result.rowCount) apiError('NOT_FOUND', 'API Key 不存在', 404)
    await audit({
      userId: user.id,
      kbId: result.rows[0].kb_id,
      action: 'api_key.revoke',
      detail: { name: result.rows[0].name },
      ip: clientIp(req)
    })
    return { ok: true }
  }
}
