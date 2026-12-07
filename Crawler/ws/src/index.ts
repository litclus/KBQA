import { createServer } from 'node:http'
import { Redis } from 'ioredis'
import { WebSocket, WebSocketServer } from 'ws'
import { crawlInputSchema } from '@kbqa/shared'

const port = Number(process.env.WS_PORT || 3001)
const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379'
const redis = new Redis(redisUrl, { maxRetriesPerRequest: null })

interface WsTicket {
  kbId: string
  jobId: string
}

function parseTicket(raw: string | null): WsTicket | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as WsTicket
    return parsed.jobId && parsed.kbId ? parsed : null
  } catch {
    return null
  }
}

const http = createServer((request, response) => {
  if (request.url === '/healthz') {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ ok: true }))
    return
  }
  response.writeHead(404)
  response.end()
})

const wss = new WebSocketServer({ server: http, path: '/ws' })

wss.on('connection', async (socket: WebSocket, request) => {
  const url = new URL(request.url || '/ws', 'http://localhost')
  const ticketValue = await redis.get(`kbqa:ws-ticket:${url.searchParams.get('ticket') || ''}`)
  const ticket = parseTicket(ticketValue)
  if (!ticket) {
    socket.close(4401, 'invalid ticket')
    return
  }

  const channel = `kbqa:crawl:events:${ticket.jobId}`
  const stream = channel
  const subscriber = redis.duplicate()
  await subscriber.subscribe(channel)

  const forward = (raw: string) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(raw)
  }

  subscriber.on('message', (_channel, message) => forward(message))
  socket.send(
    JSON.stringify({
      type: 'log',
      jobId: ticket.jobId,
      level: 'info',
      message: 'WS connected',
      at: new Date().toISOString()
    })
  )

  const lastEventId = url.searchParams.get('lastEventId')
  if (lastEventId) {
    const entries = await redis.xrange(stream, `(${lastEventId}`, '+', 'COUNT', 200)
    for (const entry of entries as any[]) {
      const fields = entry[1] as string[]
      if (fields[1]) forward(fields[1])
    }
  } else {
    // Late viewers need the current state (screenshot, pending auth/docs)
    // even if they connect after the first events were published.
    const entries = await redis.xrevrange(stream, '+', '-', 'COUNT', 100)
    for (const entry of (entries as any[]).reverse()) {
      const fields = entry[1] as string[]
      if (fields[1]) forward(fields[1])
    }
  }

  socket.on('message', async (data) => {
    let payload: unknown
    try {
      payload = JSON.parse(data.toString())
    } catch {
      socket.send(JSON.stringify({ type: 'error', message: 'invalid JSON' }))
      return
    }
    const parsed = crawlInputSchema.safeParse(payload)
    if (!parsed.success) {
      socket.send(JSON.stringify({ type: 'error', message: 'invalid input' }))
      return
    }
    await redis
      .xadd(
        `kbqa:crawl:input:${ticket.jobId}`,
        'MAXLEN',
        '~',
        '500',
        '*',
        'data',
        JSON.stringify(parsed.data)
      )
      .catch((error) => {
        socket.send(JSON.stringify({ type: 'error', message: error instanceof Error ? error.message : 'input failed' }))
      })
  })

  const heartbeat = setInterval(() => {
    if (socket.readyState === WebSocket.OPEN) socket.ping()
  }, 30_000)

  socket.on('close', () => {
    clearInterval(heartbeat)
    void subscriber.unsubscribe(channel).catch(() => undefined)
    void subscriber.quit().catch(() => undefined)
  })
})

http.listen(port, () => {
  console.log(`[ws] listening on :${port}`)
})
