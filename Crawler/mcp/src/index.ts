/**
 * Phase 1 internal MCP control plane.
 *
 * This is deliberately a small JSON-RPC endpoint rather than a public service:
 * it binds to the internal Docker network, requires `Authorization: Bearer
 * ${MCP_TOKEN}`, and will expose crawl start/status/cancel tools in Phase 2.
 */
import express from 'express'

const app = express()
const port = Number(process.env.MCP_PORT || 3002)
const token = process.env.MCP_TOKEN || 'change-me-mcp-service-token'

app.use(express.json({ limit: '1mb' }))

app.get('/healthz', (_request, response) => {
  response.json({ ok: true, phase: 1 })
})

app.use('/mcp', (request, response, next) => {
  if (request.headers.authorization !== `Bearer ${token}`) {
    response.status(401).json({ error: 'unauthorized' })
    return
  }
  next()
})

app.post('/mcp', (request, response) => {
  const body = request.body as { id?: string | number; method?: string } | undefined
  if (!body || typeof body.method !== 'string') {
    response.status(400).json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid Request' }
    })
    return
  }

  if (body.method === 'initialize') {
    response.json({
      jsonrpc: '2.0',
      id: body.id ?? null,
      result: {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'kbqa-crawl-mcp', version: '0.1.0' }
      }
    })
    return
  }

  if (body.method === 'notifications/initialized') {
    response.status(204).end()
    return
  }

  if (body.method === 'tools/list') {
    response.json({
      jsonrpc: '2.0',
      id: body.id ?? null,
      result: {
        tools: [
          {
            name: 'crawl_status',
            description: 'Phase 2: report a crawl job status.',
            inputSchema: { type: 'object', properties: { jobId: { type: 'string' } }, required: ['jobId'] }
          }
        ]
      }
    })
    return
  }

  if (body.method === 'tools/call') {
    response.status(501).json({
      jsonrpc: '2.0',
      id: body.id ?? null,
      error: { code: -32000, message: 'Crawl tools are implemented in Phase 2.' }
    })
    return
  }

  response.status(404).json({
    jsonrpc: '2.0',
    id: body.id ?? null,
    error: { code: -32601, message: 'Method not found' }
  })
})

app.listen(port, () => {
  console.log(`[mcp] internal MCP listening on :${port}`)
})
