/**
 * Phase 1 scaffold for the crawl WebSocket gateway.
 *
 * The gateway will own long-lived crawl sessions: validate the short-lived
 * ticket issued by the API, subscribe to `kbqa:crawl:events:<jobId>`, relay
 * screenshots/events, and write user input (login fields, captcha, document
 * selection) to `kbqa:crawl:input:<jobId>`.
 */
import { createServer } from 'node:http'
import { WebSocketServer } from 'ws'

const port = Number(process.env.WS_PORT || 3001)

const http = createServer((request, response) => {
  if (request.url === '/healthz') {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ ok: true, phase: 1 }))
    return
  }
  response.writeHead(404)
  response.end()
})

const wss = new WebSocketServer({ server: http, path: '/ws' })

wss.on('connection', (socket) => {
  socket.send(
    JSON.stringify({
      type: 'log',
      level: 'info',
      message: 'WS gateway phase 1 ready; ticket validation lands in Phase 2.'
    })
  )
  socket.on('message', (data) => {
    if (data.toString() === 'ping') socket.send('pong')
  })
})

http.listen(port, () => {
  console.log(`[ws] listening on :${port}`)
})
