import { requireRouteParam } from '../../../../utils/core/http'
import { defineEventHandler,  readBody } from 'h3'
import { z } from 'zod'
import { audit } from '../../../../utils/ops/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../../../utils/security/auth'
import { adminQuery } from '../../../../utils/core/db'
import { requireKbRole } from '../../../../utils/knowledge/kb'
import { parseInput } from '../../../../utils/core/validate'

const inputSchema = z
  .object({
    question: z.string().min(1).max(1000),
    expectedUrl: z.string().url().optional(),
    expectedTitle: z.string().max(300).optional()
  })
  .refine((value) => value.expectedUrl || value.expectedTitle, {
    message: '至少填写 expectedUrl 或 expectedTitle'
  })

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor'])
  const input = parseInput(inputSchema, await readBody(event))
  const result = await adminQuery(
    `INSERT INTO eval_cases (kb_id, question, expected_url, expected_title, created_by)
     VALUES ($1,$2,$3,$4,$5)
     RETURNING id, question, expected_url, expected_title, created_at`,
    [kb.id, input.question, input.expectedUrl ?? null, input.expectedTitle ?? null, user.id]
  )
  await audit({
    userId: user.id,
    kbId: kb.id,
    action: 'eval.case.create',
    detail: { question: input.question },
    ip: clientIp(event)
  })
  const row = result.rows[0]!
  return {
    case: {
      id: row.id,
      question: row.question,
      expectedUrl: row.expected_url,
      expectedTitle: row.expected_title,
      createdAt: row.created_at.toISOString()
    }
  }
})
