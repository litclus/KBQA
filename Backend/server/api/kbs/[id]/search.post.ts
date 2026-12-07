import { createHash } from 'node:crypto'
import { z } from 'zod'
import { createError, defineEventHandler, getRouterParam, readBody } from 'h3'
import { assertSameOrigin, requireUser } from '../../../utils/auth'
import { requireKbRole } from '../../../utils/kb'
import { embedQuery, rerank, searchKb } from '../../../utils/rag'
import { getJson, getKbVersion, rateLimit, setJson } from '../../../utils/redis'
import { env, intEnv } from '../../../utils/env'
import { parseInput } from '../../../utils/validate'

const inputSchema = z.object({ query: z.string().min(1).max(2000) })

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = getRouterParam(event, 'id')
  if (!kbId) throw new Error('missing kb id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  if (!(await rateLimit(`kbqa:rate:search:${user.id}:${kb.id}`, 60, 60))) {
    throw createError({ statusCode: 429, statusMessage: '检索请求过于频繁' })
  }
  const input = parseInput(inputSchema, await readBody(event))
  const cacheEnabled = kb.settings?.cacheEnabled ?? env('CACHE_ENABLED', 'true') !== 'false'
  const cacheKey = cacheEnabled
    ? `kbqa:search:${kb.id}:${await getKbVersion(kb.id)}:${env('CACHE_VERSION', '1')}:${createHash(
        'sha1'
      )
        .update(input.query.trim().toLowerCase())
        .digest('hex')}`
    : ''
  if (cacheKey) {
    const cached = await getJson<{
      elapsedMs: number
      candidates: number
      hits: Array<Record<string, unknown>>
    }>(cacheKey).catch(() => null)
    if (cached) return { ...cached, query: input.query, cached: true }
  }

  const started = performance.now()
  const vector = await embedQuery(input.query)
  const candidates = await searchKb(kb, input.query, vector)
  const hits = await rerank(
    input.query,
    candidates,
    kb.settings?.rerankEnabled,
    kb.settings?.topK
  )
  const payload = {
    query: input.query,
    elapsedMs: Math.round(performance.now() - started),
    candidates: candidates.length,
    hits: hits.map((hit) => ({
      ...hit,
      content: hit.content.slice(0, 1000)
    }))
  }
  if (cacheKey) {
    await setJson(cacheKey, payload, intEnv('RETRIEVAL_CACHE_TTL', 300)).catch(() => undefined)
  }
  return { ...payload, cached: false }
})
