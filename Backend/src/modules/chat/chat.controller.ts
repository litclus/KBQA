import { randomUUID } from 'node:crypto'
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
  Res,
  UseGuards
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { z } from 'zod'
import { chatRequestSchema, type Source } from '@kbqa/shared'
import { appPool } from '../../../server/utils/core/db'
import { assertSameOrigin, type UserRow } from '../../../server/utils/security/auth'
import { apiError, pageMeta, pagination } from '../../../server/utils/core/http'
import { requireKbRole } from '../../../server/utils/knowledge/kb'
import { rateLimit } from '../../../server/utils/core/redis'
import { runRagGraph } from '../../../server/utils/knowledge/graph'
import { parseInput } from '../../../server/utils/core/validate'
import { SessionGuard, CurrentUser } from '../../common/auth'

interface SessionRow {
  id: string
  title: string
}

interface MessageRow {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  sources: Source[]
}

const createSessionSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().max(80).optional()
})

const updateSessionSchema = z.object({ title: z.string().min(1).max(80) })

@Controller('kbs/:id')
@UseGuards(SessionGuard)
export class ChatController {
  @Get('sessions')
  async listSessions(
    @Param('id') kbId: string,
    @Query() query: unknown,
    @CurrentUser() user: UserRow
  ) {
    const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
    const { limit, offset } = pagination(query)
    const [result, count] = await Promise.all([
      appPool.query(
        `SELECT id, kb_id, title, created_at, updated_at
           FROM chat_sessions
          WHERE kb_id = $1 AND user_id = $2
          ORDER BY updated_at DESC LIMIT $3 OFFSET $4`,
        [kb.id, user.id, limit, offset]
      ),
      appPool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM chat_sessions WHERE kb_id = $1 AND user_id = $2`,
        [kb.id, user.id]
      )
    ])
    return {
      sessions: result.rows.map((row) => ({
        id: row.id,
        kbId: row.kb_id,
        title: row.title,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString()
      })),
      pagination: pageMeta(Number(count.rows[0]?.count ?? 0), limit, offset)
    }
  }

  @Post('sessions')
  @HttpCode(200)
  async createSession(
    @Req() req: Request,
    @Param('id') kbId: string,
    @Body() body: unknown,
    @CurrentUser() user: UserRow
  ) {
    assertSameOrigin(req)
    const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
    const input = parseInput(createSessionSchema, body ?? {})
    const result = await appPool.query(
      `INSERT INTO chat_sessions (id, kb_id, user_id, title)
       VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4)
       ON CONFLICT (id) DO NOTHING
       RETURNING id, kb_id, title, created_at, updated_at`,
      [input.id ?? null, kb.id, user.id, input.title?.trim() || '新对话']
    )
    let row = result.rows[0]
    if (!row && input.id) {
      const existing = await appPool.query(
        `SELECT id, kb_id, title, created_at, updated_at FROM chat_sessions
          WHERE id = $1 AND kb_id = $2 AND user_id = $3`,
        [input.id, kb.id, user.id]
      )
      row = existing.rows[0]
    }
    if (!row) apiError('CONFLICT', '会话 ID 冲突', 409)
    return {
      session: {
        id: row.id,
        kbId: row.kb_id,
        title: row.title,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString()
      }
    }
  }

  @Get('sessions/:sessionId')
  async getSession(
    @Param('id') kbId: string,
    @Param('sessionId') sessionId: string,
    @CurrentUser() user: UserRow
  ) {
    const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])

    const session = await appPool.query(
      `SELECT id FROM chat_sessions WHERE id = $1 AND kb_id = $2 AND user_id = $3`,
      [sessionId, kb.id, user.id]
    )
    if (!session.rowCount) return { messages: [] }

    const result = await appPool.query(
      `SELECT id, role, content, sources, created_at
         FROM chat_messages
        WHERE session_id = $1
        ORDER BY created_at ASC`,
      [sessionId]
    )
    return {
      messages: result.rows.map((row) => ({
        id: row.id,
        sessionId,
        role: row.role,
        content: row.content,
        sources: row.sources,
        createdAt: row.created_at.toISOString()
      }))
    }
  }

  @Patch('sessions/:sessionId')
  async updateSession(
    @Param('id') kbId: string,
    @Param('sessionId') sessionId: string,
    @Body() body: unknown,
    @CurrentUser() user: UserRow
  ) {
    const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
    const input = parseInput(updateSessionSchema, body)
    const result = await appPool.query(
      `UPDATE chat_sessions SET title = $4, updated_at = now()
        WHERE id = $1 AND kb_id = $2 AND user_id = $3
        RETURNING id, title`,
      [sessionId, kb.id, user.id, input.title.trim()]
    )
    if (!result.rowCount) apiError('NOT_FOUND', '会话不存在', 404)
    return { session: { id: sessionId, title: result.rows[0].title } }
  }

  @Delete('sessions/:sessionId')
  async deleteSession(
    @Param('id') kbId: string,
    @Param('sessionId') sessionId: string,
    @CurrentUser() user: UserRow
  ) {
    const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
    await appPool.query(
      `DELETE FROM chat_sessions WHERE id = $1 AND kb_id = $2 AND user_id = $3`,
      [sessionId, kb.id, user.id]
    )
    return { ok: true }
  }

  @Post('chat')
  @HttpCode(200)
  async chat(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id') kbId: string,
    @Body() body: unknown,
    @CurrentUser() user: UserRow
  ) {
    assertSameOrigin(req)
    const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
    if (!(await rateLimit(`kbqa:rate:chat:${user.id}:${kb.id}`, 20, 60))) {
      apiError('RATE_LIMITED', '对话请求过于频繁，请稍后再试', 429)
    }
    const input = parseInput(chatRequestSchema, body)

    let session: SessionRow | null = null
    if (input.sessionId) {
      const result = await appPool.query<SessionRow>(
        `SELECT id, title FROM chat_sessions WHERE id = $1 AND kb_id = $2 AND user_id = $3`,
        [input.sessionId, kb.id, user.id]
      )
      session = result.rows[0] ?? null
      if (!session) apiError('NOT_FOUND', '会话不存在', 404)
    } else {
      const result = await appPool.query<SessionRow>(
        `INSERT INTO chat_sessions (kb_id, user_id, title) VALUES ($1,$2,$3) RETURNING id, title`,
        [kb.id, user.id, (input.query ?? input.message).slice(0, 40)]
      )
      session = result.rows[0]!
    }

    const userMessageId = randomUUID()
    await appPool.query(
      `INSERT INTO chat_messages (id, session_id, role, content) VALUES ($1,$2,'user',$3)`,
      [userMessageId, session.id, input.message]
    )

    res.setHeader('content-type', 'text/event-stream; charset=utf-8')
    res.setHeader('cache-control', 'no-cache, no-transform')
    res.setHeader('connection', 'keep-alive')
    res.setHeader('x-accel-buffering', 'no')
    res.flushHeaders?.()

    let closed = false
    const abortController = new AbortController()
    req.on('close', () => {
      closed = true
      abortController.abort()
    })

    const send = (payload: unknown) => {
      if (closed || res.writableEnded) return
      res.write(`data: ${JSON.stringify(payload)}\n\n`)
    }

    send({ type: 'meta', sessionId: session.id, userMessageId })

    try {
      const historyResult = await appPool.query<MessageRow>(
        `SELECT id, role, content, sources FROM chat_messages
          WHERE session_id = $1 AND id <> $2
          ORDER BY created_at DESC LIMIT 8`,
        [session.id, userMessageId]
      )
      const history = historyResult.rows
        .reverse()
        .map((message) => `${message.role === 'user' ? '用户' : '助手'}：${message.content}`)
        .join('\n')

      const result = await runRagGraph({
        query: input.message,
        retrievalQuery: input.query,
        extraContext: input.context,
        history,
        kb,
        signal: abortController.signal,
        emit: (ragEvent) => send(ragEvent)
      })

      const assistantId = randomUUID()
      await appPool.query(
        `INSERT INTO chat_messages (id, session_id, role, content, sources)
         VALUES ($1,$2,'assistant',$3,$4::jsonb)`,
        [assistantId, session.id, result.answer, JSON.stringify(result.sources)]
      )
      await appPool.query(`UPDATE chat_sessions SET updated_at = now() WHERE id = $1`, [session.id])
      send({ type: 'done', sessionId: session.id, messageId: assistantId })
      if (!closed) res.end()
    } catch (error) {
      console.error('[chat]', error)
      if (!abortController.signal.aborted) {
        send({
          type: 'error',
          message: error instanceof Error ? error.message : '回答生成失败，请稍后重试'
        })
      }
      if (!closed) res.end()
    }
  }
}
