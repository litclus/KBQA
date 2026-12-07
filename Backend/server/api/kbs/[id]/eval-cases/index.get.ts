import { defineEventHandler, getRouterParam } from 'h3'
import { requireUser } from '../../../../utils/auth'
import { adminQuery } from '../../../../utils/db'
import { requireKbRole } from '../../../../utils/kb'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const kbId = getRouterParam(event, 'id')
  if (!kbId) throw new Error('missing kb id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor', 'viewer'])
  const result = await adminQuery(
    `SELECT id, question, expected_url, expected_title, created_at
       FROM eval_cases WHERE kb_id = $1 ORDER BY created_at DESC LIMIT 200`,
    [kb.id]
  )
  return {
    cases: result.rows.map((row) => ({
      id: row.id,
      question: row.question,
      expectedUrl: row.expected_url,
      expectedTitle: row.expected_title,
      createdAt: row.created_at.toISOString()
    }))
  }
})
