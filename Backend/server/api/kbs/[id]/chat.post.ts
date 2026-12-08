import { createHash, randomUUID } from 'node:crypto'
import { chatRequestSchema, type Source } from '@kbqa/shared'
import { ChatOpenAI } from '@langchain/openai'
import { HumanMessage, SystemMessage } from '@langchain/core/messages'
import { defineEventHandler, readBody, setHeader } from 'h3'
import { appPool } from '../../../utils/core/db'
import { assertSameOrigin, requireUser } from '../../../utils/security/auth'
import { env, intEnv } from '../../../utils/config/env'
import { apiError, requireRouteParam } from '../../../utils/core/http'
import { requireKbRole } from '../../../utils/knowledge/kb'
import { getProviderConfig } from '../../../utils/config/providers'
import { buildPrompt, embedQuery, rerank, searchKb } from '../../../utils/knowledge/rag'
import { getJson, getKbVersion, rateLimit, setJson } from '../../../utils/core/redis'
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

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : (part as { text?: string }).text ?? ''))
      .join('')
  }
  return String(content ?? '')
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
      [kb.id, user.id, input.message.slice(0, 40)]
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

    const cacheEnabled = kb.settings?.cacheEnabled ?? env('CACHE_ENABLED', 'true') !== 'false'
    const cacheKey =
      cacheEnabled && !history
        ? `kbqa:answer:${kb.id}:${await getKbVersion(kb.id)}:${env('CACHE_VERSION', '1')}:${createHash(
            'sha1'
          )
            .update(input.message.trim().toLowerCase())
            .digest('hex')}`
        : ''
    if (cacheKey) {
      const cached = await getJson<{ answer: string; sources: Source[] }>(cacheKey).catch(() => null)
      if (cached) {
        const sources = cached.sources ?? []
        send({ type: 'sources', sources })
        for (let offset = 0; offset < cached.answer.length; offset += 80) {
          send({ type: 'token', text: cached.answer.slice(offset, offset + 80) })
        }
        const assistantId = randomUUID()
        await appPool.query(
          `INSERT INTO chat_messages (id, session_id, role, content, sources)
           VALUES ($1,$2,'assistant',$3,$4::jsonb)`,
          [assistantId, session.id, cached.answer, JSON.stringify(sources)]
        )
        await appPool.query(`UPDATE chat_sessions SET updated_at = now() WHERE id = $1`, [session.id])
        send({ type: 'done', sessionId: session.id, messageId: assistantId })
        if (!closed) event.node.res.end()
        return
      }
    }

    const vector = await embedQuery(input.message)
    const candidates = await searchKb(kb, input.message, vector)
    const hits = await rerank(
      input.message,
      candidates,
      kb.settings?.rerankEnabled,
      kb.settings?.topK
    )
    const sources: Source[] = hits.map((hit) => ({
      chunkId: hit.chunkId,
      documentId: hit.documentId,
      title: hit.title,
      url: hit.url,
      path: hit.path,
      pageFrom: hit.pageFrom,
      pageTo: hit.pageTo,
      content: hit.content.slice(0, 1200),
      score: hit.score
    }))
    send({ type: 'sources', sources })

    let answer = ''
    if (!hits.length) {
      answer = '知识库中没有找到足够信息来回答这个问题。'
      send({ type: 'token', text: answer })
    } else {
      const provider = await getProviderConfig('completions')
      const apiKey = provider.apiKey
      if (!apiKey) throw new Error('未配置 Completions API Key，请在管理后台 API 配置中设置')
      const prompt = buildPrompt(
        history ? `对话历史：\n${history}\n\n当前问题：${input.message}` : input.message,
        hits,
        kb.settings?.systemPrompt,
        kb.settings?.answerLanguage
      )
      const model = new ChatOpenAI({
        apiKey,
        model: kb.settings?.model?.trim() || provider.model || 'deepseek-chat',
        temperature: kb.settings?.temperature ?? 0.2,
        maxTokens: kb.settings?.maxTokens ?? intEnv('CHAT_MAX_TOKENS', 1600),
        configuration: {
          baseURL: provider.baseUrl || 'https://api.openai.com/v1',
          defaultHeaders: provider.session
            ? { 'x-opencode-session': provider.session }
            : undefined
        }
      })
      const stream = await model.stream(
        [new SystemMessage(prompt.system), new HumanMessage(prompt.user)],
        { signal: abortController.signal }
      )
      for await (const chunk of stream) {
        if (closed) break
        const token = textOf(chunk.content)
        if (!token) continue
        answer += token
        send({ type: 'token', text: token })
      }
    }

    const assistantId = randomUUID()
    await appPool.query(
      `INSERT INTO chat_messages (id, session_id, role, content, sources)
       VALUES ($1,$2,'assistant',$3,$4::jsonb)`,
      [assistantId, session.id, answer, JSON.stringify(sources)]
    )
    await appPool.query(`UPDATE chat_sessions SET updated_at = now() WHERE id = $1`, [session.id])
    if (cacheKey && answer) {
      await setJson(cacheKey, { answer, sources }, intEnv('ANSWER_CACHE_TTL', 3600)).catch(() => undefined)
    }
    send({ type: 'done', sessionId: session.id, messageId: assistantId })
    if (!closed) event.node.res.end()
  } catch (error) {
    console.error('[chat]', error)
    if (!abortController.signal.aborted) {
      send({ type: 'error', message: '回答生成失败，请稍后重试' })
    }
    if (!closed) event.node.res.end()
  }
})
