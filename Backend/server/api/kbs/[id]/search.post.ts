import { z } from 'zod'
import { defineEventHandler, getRouterParam, readBody } from 'h3'
import { assertSameOrigin, requireUser } from '../../../utils/auth'
import { requireKbRole } from '../../../utils/kb'
import { embedQuery, rerank, searchKb } from '../../../utils/rag'
import { parseInput } from '../../../utils/validate'

const inputSchema = z.object({ query: z.string().min(1).max(2000) })

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = getRouterParam(event, 'id')
  if (!kbId) throw new Error('missing kb id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  const input = parseInput(inputSchema, await readBody(event))
  const started = performance.now()
  const vector = await embedQuery(input.query)
  const candidates = await searchKb(kb, input.query, vector)
  const hits = await rerank(input.query, candidates)
  return {
    query: input.query,
    elapsedMs: Math.round(performance.now() - started),
    candidates: candidates.length,
    hits: hits.map((hit) => ({
      ...hit,
      content: hit.content.slice(0, 1000)
    }))
  }
})
