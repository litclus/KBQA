import { z } from 'zod'
import { defineEventHandler, readBody, setHeader, setResponseStatus } from 'h3'
import { assertSameOrigin, requireUser } from '../../utils/security/auth'
import { getProviderConfig } from '../../utils/config/providers'
import { apiError } from '../../utils/core/http'
import { rateLimit } from '../../utils/core/redis'
import { parseInput } from '../../utils/core/validate'

const inputSchema = z.object({
  text: z.string().min(1).max(8000),
  voice: z.string().min(1).max(40).optional()
})

interface StreamChunk {
  choices?: Array<{
    delta?: { audio?: { data?: string } }
    message?: { audio?: { data?: string } }
  }>
}

function audioData(payload: StreamChunk): string | null {
  const choice = payload.choices?.[0]
  return choice?.delta?.audio?.data ?? choice?.message?.audio?.data ?? null
}

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  if (!(await rateLimit(`kbqa:rate:tts:${user.id}`, 30, 60))) {
    apiError('RATE_LIMITED', '语音合成过于频繁', 429)
  }

  const input = parseInput(inputSchema, await readBody(event))
  const provider = await getProviderConfig('tts')
  const apiKey = provider.apiKey
  if (!apiKey) apiError('CONFLICT', '未配置 TTS API Key，请在管理后台 API 配置中设置', 503)
  const base = (provider.baseUrl || 'https://api.xiaomimimo.com/v1').replace(/\/$/, '')
  const voice = input.voice || provider.voice || '冰糖'

  const upstream = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      model: provider.model || 'mimo-v2.5-tts',
      messages: [
        {
          role: 'user',
          content: '请用自然、清晰、适合知识库问答的语气朗读下面的内容。'
        },
        { role: 'assistant', content: input.text }
      ],
      audio: { format: 'pcm16', voice },
      stream: true
    }),
    signal: AbortSignal.timeout(180_000)
  }).catch((error) => {
    throw new Error(`TTS upstream failed: ${error instanceof Error ? error.message : error}`)
  })

  if (!upstream.ok || !upstream.body) {
    const text = await upstream.text().catch(() => '')
    setResponseStatus(event, 502)
    setHeader(event, 'content-type', 'application/json')
    return { error: { message: text || `TTS upstream returned ${upstream.status}` } }
  }

  const contentType = upstream.headers.get('content-type') ?? ''
  if (!contentType.includes('text/event-stream')) {
    const body = (await upstream.json().catch(() => null)) as StreamChunk | null
    const data = body ? audioData(body) : null
    if (!data) {
      setResponseStatus(event, 502)
      setHeader(event, 'content-type', 'application/json')
      return { error: { message: 'TTS upstream returned no audio' } }
    }
    setHeader(event, 'content-type', 'application/octet-stream')
    setHeader(event, 'cache-control', 'no-store')
    return Buffer.from(data, 'base64')
  }

  setHeader(event, 'content-type', 'application/octet-stream')
  setHeader(event, 'cache-control', 'no-store')
  setHeader(event, 'x-accel-buffering', 'no')
  event.node.res.flushHeaders?.()

  const reader = upstream.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const blocks = buffer.split('\n\n')
      buffer = blocks.pop() ?? ''
      for (const block of blocks) {
        const line = block
          .split('\n')
          .find((item) => item.startsWith('data:'))
        if (!line) continue
        const raw = line.slice(5).trim()
        if (!raw || raw === '[DONE]') continue
        try {
          const payload = JSON.parse(raw) as StreamChunk
          const data = audioData(payload)
          if (data) event.node.res.write(Buffer.from(data, 'base64'))
        } catch {
          // Ignore non-JSON keepalive frames.
        }
      }
    }
  } finally {
    event.node.res.end()
  }
})
