import { requireRouteParam } from '../../../../utils/http'
import { crawlRecipeSchema, type CrawlRecipe } from '@kbqa/shared'
import { defineEventHandler, readBody } from 'h3'
import { z } from 'zod'
import { assertSameOrigin, requireUser } from '../../../../utils/auth'
import { createTarget } from '../../../../utils/crawl'
import { requireKbRole } from '../../../../utils/kb'
import { parseInput } from '../../../../utils/validate'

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
