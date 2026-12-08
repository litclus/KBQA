import { z } from 'zod'
import type { Kb } from '@kbqa/shared'
import { defineEventHandler, readBody } from 'h3'
import { assertSameOrigin, requireUser, type UserRow } from '../utils/security/auth'
import { env, intEnv } from '../utils/config/env'
import { apiError } from '../utils/core/http'
import { listKbs } from '../utils/knowledge/kb'
import { embedQuery, rerank, searchKb, type SearchHit } from '../utils/knowledge/rag'
import { rateLimit } from '../utils/core/redis'
import { parseInput } from '../utils/core/validate'

interface KbHit extends SearchHit {
  kbId: string
  kbName: string
}

const inputSchema = z.object({
  query: z.string().min(1).max(2000),
  kbIds: z.array(z.string().uuid()).max(50).optional(),
  limit: z.number().int().min(1).max(30).default(10)
})

const READ_SCOPES = ['kb:read', 'kb:write', 'kb:admin', '*']

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user: UserRow = await requireUser(event)
  if (user.api_key_id) {
    const scopes: string[] = user.api_key_scopes ?? []
    if (!scopes.some((scope) => READ_SCOPES.includes(scope))) {
      apiError('FORBIDDEN', 'API Key 没有检索权限', 403)
    }
  }
  if (!(await rateLimit(`kbqa:rate:global-search:${user.id}`, 60, 60))) {
    apiError('RATE_LIMITED', '检索请求过于频繁', 429)
  }
  const input = parseInput(inputSchema, await readBody(event))
  const limit = input.limit ?? 10

  const available: Kb[] = await listKbs(user)
  const wanted = input.kbIds ? new Set(input.kbIds) : null
  const kbs: Kb[] = wanted ? available.filter((kb) => wanted.has(kb.id)) : available
  if (!kbs.length) {
    return {
      query: input.query,
      elapsedMs: 0,
      candidates: 0,
      kbs: [],
      hits: []
    }
  }

  const started = performance.now()
  const vector = await embedQuery(input.query)
  const perKb: KbHit[][] = await Promise.all(
    kbs.map(async (kb): Promise<KbHit[]> => {
      const hits: SearchHit[] = await searchKb(kb, input.query, vector)
      return hits.map((hit) => ({ ...hit, kbId: kb.id, kbName: kb.name }))
    })
  )
  const merged: KbHit[] = perKb.flat().sort((a, b) => b.score - a.score)
  const seen = new Set<string>()
  const unique: KbHit[] = merged.filter((hit) => {
    const key = `${hit.kbId}:${hit.chunkId}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const candidates = unique.length
  const rerankCandidates = Math.min(
    unique.length,
    Math.max(limit, intEnv('GLOBAL_RERANK_CANDIDATES', 40))
  )
  const ranked = await rerank(
    input.query,
    unique.slice(0, rerankCandidates),
    env('RERANK_ENABLED', 'true') !== 'false',
    limit
  )
  const byChunk = new Map(unique.map((hit) => [hit.chunkId, hit]))
  const hits = ranked.map((hit) => {
    const source = byChunk.get(hit.chunkId)
    return {
      ...hit,
      kbId: source?.kbId ?? '',
      kbName: source?.kbName ?? '',
      content: hit.content.slice(0, 1000)
    }
  })

  return {
    query: input.query,
    elapsedMs: Math.round(performance.now() - started),
    candidates,
    kbs: kbs.map((kb) => ({ id: kb.id, name: kb.name })),
    hits
  }
})
