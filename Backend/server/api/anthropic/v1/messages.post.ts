import { randomUUID } from 'node:crypto'
import { defineEventHandler, getHeader, readBody, setHeader, setResponseStatus } from 'h3'
import { assertSameOrigin, requireUser } from '../../../utils/security/auth'
import { env } from '../../../utils/config/env'
import { apiError } from '../../../utils/core/http'
import { listKbs } from '../../../utils/knowledge/kb'
import { attachmentContext } from '../../../utils/knowledge/attachments'

interface AnthropicBody {
  messages?: Array<{ role?: string; content?: unknown }>
  system?: string
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => {
      if (block && typeof block === 'object' && (block as { type?: string }).type === 'text') {
        return String((block as { text?: string }).text ?? '')
      }
      return ''
    })
    .join('')
}

function fileIdsOf(content: unknown): string[] {
  if (!Array.isArray(content)) return []
  return content.flatMap((block) => {
    if (!block || typeof block !== 'object') return []
    const value = block as {
      type?: string
      source?: { type?: string; file_id?: string }
    }
    if (
      (value.type === 'document' || value.type === 'image') &&
      value.source?.type === 'file' &&
      value.source.file_id
    ) {
      return [value.source.file_id]
    }
    return []
  })
}

function sse(event: string | null, data: unknown): string {
  const payload = `data: ${JSON.stringify(data)}\n\n`
  return event ? `event: ${event}\n${payload}` : payload
}

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const body = (await readBody(event).catch(() => ({}))) as AnthropicBody
  const kbs = await listKbs(user)
  const requested = getHeader(event, 'x-kbqa-kb') ?? ''
  const kb = requested ? kbs.find((item) => item.id === requested) : kbs[0]
  if (!kb) apiError('NOT_FOUND', '没有可用的知识库', 404)

  const turns = (body.messages ?? [])
    .filter(
      (message): message is { role: 'user' | 'assistant'; content: unknown } =>
        message.role === 'user' || message.role === 'assistant'
    )
    .map((message) => ({
      role: message.role,
      text: textOf(message.content).trim(),
      files: message.role === 'user' ? fileIdsOf(message.content) : []
    }))
    .filter((message) => message.text || message.files.length > 0)

  const lastUserIndex = turns.map((turn) => turn.role).lastIndexOf('user')
  if (lastUserIndex < 0) apiError('VALIDATION_FAILED', '缺少用户消息', 400)
  const last = turns[lastUserIndex]!
  const attachmentText = await attachmentContext(user.id, last.files)
  const message = last.text || '请总结附件内容'
  const query = last.text || '总结附件内容'

  const port = env('PORT', env('NITRO_PORT', '8080'))
  const sessionId = getHeader(event, 'x-kbqa-session') ?? ''
  const upstream = await fetch(`http://127.0.0.1:${port}/api/kbs/${kb.id}/chat`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: getHeader(event, 'cookie') ?? ''
    },
    body: JSON.stringify({
      message,
      query,
      ...(attachmentText ? { context: attachmentText } : {}),
      ...(sessionId ? { sessionId } : {})
    })
  }).catch((error) => {
    throw new Error(`chat upstream failed: ${error instanceof Error ? error.message : error}`)
  })

  if (!upstream.ok || !upstream.body) {
    const text = await upstream.text().catch(() => '')
    setResponseStatus(event, 502)
    setHeader(event, 'content-type', 'application/json')
    return { error: { message: text || `chat upstream returned ${upstream.status}` } }
  }

  setHeader(event, 'content-type', 'text/event-stream; charset=utf-8')
  setHeader(event, 'cache-control', 'no-cache, no-transform')
  setHeader(event, 'connection', 'keep-alive')
  setHeader(event, 'x-accel-buffering', 'no')
  event.node.res.flushHeaders?.()

  const write = (chunk: string) => {
    if (!event.node.res.writableEnded) event.node.res.write(chunk)
  }

  const id = randomUUID()
  write(
    sse('message_start', {
      type: 'message_start',
      message: {
        id,
        model: 'kbqa',
        usage: {
          input_tokens: 0,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
          output_tokens: 0
        }
      }
    })
  )
  write(
    sse('content_block_start', {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'text', text: '', citations: [] }
    })
  )

  const abort = new AbortController()
  event.node.req.on('close', () => abort.abort())

  let wroteText = false
  let finished = false
  try {
    const reader = upstream.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const blocks = buffer.split('\n\n')
      buffer = blocks.pop() ?? ''
      for (const block of blocks) {
        const line = block.split('\n').find((item) => item.startsWith('data: '))
        if (!line) continue
        let payload: {
          type?: string
          text?: string
          sources?: Array<{ title?: string; url?: string; path?: string }>
          message?: string
        }
        try {
          payload = JSON.parse(line.slice(6)) as typeof payload
        } catch {
          continue
        }
        if (payload.type === 'sources') {
          for (const source of payload.sources ?? []) {
            write(
              sse('content_block_delta', {
                type: 'content_block_delta',
                index: 0,
                delta: {
                  type: 'citations_delta',
                  citation: {
                    type: 'web_search_result_location',
                    url: source.url ?? source.path ?? '',
                    title: source.title ?? null,
                    cited_text: '',
                    encrypted_index: ''
                  }
                }
              })
            )
          }
        }
        if (payload.type === 'token' && payload.text) {
          wroteText = true
          write(
            sse('content_block_delta', {
              type: 'content_block_delta',
              index: 0,
              delta: { type: 'text_delta', text: payload.text }
            })
          )
        }
        if (payload.type === 'error') {
          write(`data: ${JSON.stringify({ error: { message: payload.message ?? '回答失败' } })}\n\n`)
          finished = true
        }
        if (payload.type === 'done') {
          finished = true
        }
      }
      if (finished) break
    }
  } catch (error) {
    write(
      `data: ${JSON.stringify({
        error: { message: error instanceof Error ? error.message : '回答失败' }
      })}\n\n`
    )
  }

  if (!wroteText && !finished) {
    write(
      sse('content_block_delta', {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: '知识库中没有找到足够信息来回答这个问题。' }
      })
    )
  }
  write(sse('content_block_stop', { type: 'content_block_stop', index: 0 }))
  write(
    sse('message_delta', {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: {
        input_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        output_tokens: 0
      }
    })
  )
  write(sse('message_stop', { type: 'message_stop' }))
  event.node.res.end()
})
