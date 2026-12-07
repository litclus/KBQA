import { randomUUID } from 'node:crypto'
import express from 'express'
import { Redis } from 'ioredis'
import pg from 'pg'
import { z } from 'zod'
import { crawlRecipeSchema } from '@kbqa/shared'

const app = express()
const port = Number(process.env.MCP_PORT || 3002)
if (process.env.NODE_ENV === 'production' && !process.env.MCP_TOKEN) {
  throw new Error('MCP_TOKEN is required in production')
}
const token = process.env.MCP_TOKEN || 'change-me-mcp-service-token'
const databaseUrl = process.env.DATABASE_URL || 'postgres://kbqa:kbqa@localhost:5433/kbqa'
const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 3 })
const redis = new Redis(redisUrl, { maxRetriesPerRequest: null })

app.use(express.json({ limit: '1mb' }))

app.get('/healthz', (_request, response) => {
  response.json({ ok: true })
})

app.use('/mcp', (request, response, next) => {
  if (request.headers.authorization !== `Bearer ${token}`) {
    response.status(401).json({ error: 'unauthorized' })
    return
  }
  next()
})

const tools = [
  {
    name: 'crawl_start',
    description: 'Start a crawl job for a knowledge base. recipe follows CrawlRecipe.',
    inputSchema: {
      type: 'object',
      properties: {
        kbId: { type: 'string' },
        name: { type: 'string' },
        recipe: { type: 'object' }
      },
      required: ['kbId', 'recipe']
    }
  },
  {
    name: 'crawl_status',
    description: 'Read a crawl job status and stats.',
    inputSchema: {
      type: 'object',
      properties: { jobId: { type: 'string' } },
      required: ['jobId']
    }
  },
  {
    name: 'crawl_cancel',
    description: 'Request cancellation of a crawl job.',
    inputSchema: {
      type: 'object',
      properties: { jobId: { type: 'string' } },
      required: ['jobId']
    }
  }
]

function result(id: string | number | undefined, payload: unknown) {
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    result: {
      content: [{ type: 'text', text: JSON.stringify(payload) }]
    }
  }
}

function toolError(id: string | number | undefined, message: string) {
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    result: {
      isError: true,
      content: [{ type: 'text', text: message }]
    }
  }
}

async function callTool(name: string, args: unknown) {
  if (name === 'crawl_start') {
    const input = z
      .object({
        kbId: z.string().uuid(),
        name: z.string().min(1).max(120).optional(),
        recipe: crawlRecipeSchema
      })
      .parse(args)

    const kb = await pool.query(`SELECT id FROM kbs WHERE id = $1 AND status = 'active'`, [input.kbId])
    if (!kb.rowCount) throw new Error('knowledge base not found')

    const targetId = randomUUID()
    const jobId = randomUUID()
    await pool.query(
      `INSERT INTO crawl_targets (id, kb_id, name, recipe, enabled) VALUES ($1,$2,$3,$4::jsonb,true)`,
      [targetId, input.kbId, input.name || 'MCP crawl', JSON.stringify(input.recipe)]
    )
    await pool.query(
      `INSERT INTO crawl_jobs (id, kb_id, target_id, status) VALUES ($1,$2,$3,'queued')`,
      [jobId, input.kbId, targetId]
    )
    await redis.xadd('kbqa:crawl:jobs', 'MAXLEN', '~', '1000', '*', 'data', JSON.stringify({ jobId }))
    return { jobId, targetId }
  }

  if (name === 'crawl_status') {
    const input = z.object({ jobId: z.string().uuid() }).parse(args)
    const job = await pool.query(
      `SELECT id, kb_id, status, stats, error, created_at, started_at, finished_at
         FROM crawl_jobs WHERE id = $1`,
      [input.jobId]
    )
    if (!job.rowCount) throw new Error('job not found')
    return job.rows[0]
  }

  if (name === 'crawl_cancel') {
    const input = z.object({ jobId: z.string().uuid() }).parse(args)
    await pool.query(
      `UPDATE crawl_jobs SET status = 'cancelling' WHERE id = $1 AND status IN ('queued','running','waiting_input','paused')`,
      [input.jobId]
    )
    await redis.xadd(
      `kbqa:crawl:input:${input.jobId}`,
      'MAXLEN',
      '~',
      '500',
      '*',
      'data',
      JSON.stringify({ type: 'job.cancel' })
    )
    return { ok: true }
  }

  throw new Error(`unknown tool: ${name}`)
}

app.post('/mcp', async (request, response) => {
  const body = request.body as
    | { id?: string | number; method?: string; params?: { name?: string; arguments?: unknown } }
    | undefined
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
    response.json({ jsonrpc: '2.0', id: body.id ?? null, result: { tools } })
    return
  }

  if (body.method === 'tools/call') {
    const name = body.params?.name
    if (!name) {
      response.status(400).json(toolError(body.id, 'missing tool name'))
      return
    }
    try {
      const payload = await callTool(name, body.params?.arguments)
      response.json(result(body.id, payload))
    } catch (error) {
      response.json(toolError(body.id, error instanceof Error ? error.message : String(error)))
    }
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

async function shutdown() {
  await redis.quit().catch(() => undefined)
  await pool.end().catch(() => undefined)
  process.exit(0)
}

process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())
