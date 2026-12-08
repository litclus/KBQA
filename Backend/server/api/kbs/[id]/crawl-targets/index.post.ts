import { requireRouteParam } from '../../../../utils/core/http'
import { crawlRecipeSchema, type CrawlRecipe } from '@kbqa/shared'
import { defineEventHandler, readBody } from 'h3'
import { z } from 'zod'
import { assertSameOrigin, requireUser } from '../../../../utils/security/auth'
import { createTarget } from '../../../../utils/knowledge/crawl'
import { requireKbRole } from '../../../../utils/knowledge/kb'
import { parseInput } from '../../../../utils/core/validate'

const inputSchema = z.object({
  name: z.string().min(1).max(120),
  recipe: crawlRecipeSchema,
  scheduleMinutes: z.number().int().min(1).max(10080).nullable().optional()
})

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const kbId = requireRouteParam(event, 'id')
  const kb = await requireKbRole(user, kbId, ['owner', 'editor'])
  const input = parseInput(inputSchema, await readBody(event))
  return {
    target: await createTarget(
      kb,
      user,
      input.name,
      input.recipe as CrawlRecipe,
      input.scheduleMinutes
    )
  }
})
