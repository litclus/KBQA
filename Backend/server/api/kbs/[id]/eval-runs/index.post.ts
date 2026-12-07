import { createError, defineEventHandler, getRouterParam, readBody } from 'h3'
import { z } from 'zod'
import { audit } from '../../../../utils/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../../../utils/auth'
import { adminQuery } from '../../../../utils/db'
import { requireKbRole } from '../../../../utils/kb'
import { embedQuery, rerank, searchKb } from '../../../../utils/rag'
import { rateLimit } from '../../../../utils/redis'
import { parseInput } from '../../../../utils/validate'

const inputSchema = z.object({ k: z.number().int().min(1).max(20).default(5) })

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = getRouterParam(event, 'id')
  if (!kbId) throw new Error('missing kb id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor'])
  if (!(await rateLimit(`kbqa:rate:eval:${user.id}:${kb.id}`, 5, 60))) {
    throw createError({ statusCode: 429, statusMessage: '评测请求过于频繁' })
  }
  const input = parseInput(inputSchema, (await readBody(event)) ?? {})

  const cases = await adminQuery<{
    id: string
    question: string
    expected_url: string | null
    expected_title: string | null
  }>(`SELECT id, question, expected_url, expected_title FROM eval_cases WHERE kb_id = $1 LIMIT 50`, [
    kb.id
  ])
  if (!cases.rowCount) throw createError({ statusCode: 400, statusMessage: '还没有评测用例' })

  const topK = input.k ?? 5
  const detail: Array<Record<string, unknown>> = []
  let hits = 0
  for (const item of cases.rows) {
    const vector = await embedQuery(item.question)
    const candidates = await searchKb(kb, item.question, vector)
    const ranked = await rerank(
      item.question,
      candidates,
      kb.settings?.rerankEnabled,
      Math.max(topK, 10)
    )
    const top = ranked.slice(0, topK)
    const matched = top.find(
      (hit) =>
        (item.expected_url && hit.url === item.expected_url) ||
        (item.expected_title && hit.title.includes(item.expected_title))
    )
    if (matched) hits += 1
    detail.push({
      caseId: item.id,
      question: item.question,
      expectedUrl: item.expected_url,
      expectedTitle: item.expected_title,
      hit: Boolean(matched),
      actual: top.map((hit) => ({ title: hit.title, url: hit.url, score: hit.score }))
    })
  }

  const run = await adminQuery(
    `INSERT INTO eval_runs (kb_id, created_by, k, total, hit_at_k, detail)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb)
     RETURNING id, created_at`,
    [kb.id, user.id, topK, cases.rowCount, hits, JSON.stringify(detail)]
  )
  await audit({
    userId: user.id,
    kbId: kb.id,
    action: 'eval.run',
    detail: { total: cases.rowCount, hits, k: topK },
    ip: clientIp(event)
  })
  return {
    run: {
      id: run.rows[0]!.id,
      total: cases.rowCount,
      hitAtK: hits,
      hitRate: cases.rowCount ? hits / cases.rowCount : 0,
      k: topK,
      detail,
      createdAt: run.rows[0]!.created_at.toISOString()
    }
  }
})
