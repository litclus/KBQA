import { randomUUID } from 'node:crypto'
import { chatRequestSchema, type Source } from '@kbqa/shared'
import { defineEventHandler, readBody, setHeader } from 'h3'
import { appPool } from '../../../utils/core/db'
import { assertSameOrigin, requireUser } from '../../../utils/security/auth'
import { apiError, requireRouteParam } from '../../../utils/core/http'
import { requireKbRole } from '../../../utils/knowledge/kb'
import { rateLimit } from '../../../utils/core/redis'
import { runRagGraph } from '../../../utils/knowledge/graph'
import { parseInput } from '../../../utils/core/validate'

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

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  if (!(await rateLimit(`kbqa:rate:chat:${user.id}:${kb.id}`, 20, 60))) {
    apiError('RATE_LIMITED', '对话请求过于频繁，请稍后再试', 429)
  }
  const input = parseInput(chatRequestSchema, await readBody(event))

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

  setHeader(event, 'content-type', 'text/event-stream; charset=utf-8')
  setHeader(event, 'cache-control', 'no-cache, no-transform')
  setHeader(event, 'connection', 'keep-alive')
  setHeader(event, 'x-accel-buffering', 'no')
  event.node.res.flushHeaders?.()

  let closed = false
  const abortController = new AbortController()
  event.node.req.on('close', () => {
    closed = true
    abortController.abort()
  })

  const send = (payload: unknown) => {
    if (closed || event.node.res.writableEnded) return
    event.node.res.write(`data: ${JSON.stringify(payload)}\n\n`)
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
    if (!closed) event.node.res.end()
  } catch (error) {
    console.error('[chat]', error)
    if (!abortController.signal.aborted) {
      send({
        type: 'error',
        message: error instanceof Error ? error.message : '回答生成失败，请稍后重试'
      })
    }
    if (!closed) event.node.res.end()
  }
})
