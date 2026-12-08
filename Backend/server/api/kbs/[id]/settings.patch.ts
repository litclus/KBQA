import { requireRouteParam } from '../../../utils/core/http'
import { kbSettingsSchema } from '@kbqa/shared'
import { defineEventHandler,  readBody } from 'h3'
import { audit } from '../../../utils/ops/audit'
import { assertSameOrigin, clientIp, requireUser } from '../../../utils/security/auth'
import { adminQuery } from '../../../utils/core/db'
import { getKbForUser, requireKbRole } from '../../../utils/knowledge/kb'
import { redis } from '../../../utils/core/redis'
import { parseInput } from '../../../utils/core/validate'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const id = requireRouteParam(event, 'id')
  const kb = await requireKbRole(user, id, ['owner'])
  const settings = parseInput(kbSettingsSchema, await readBody(event))

  await adminQuery(
    `UPDATE kbs SET settings = settings || $2::jsonb, updated_at = now() WHERE id = $1`,
    [kb.id, JSON.stringify(settings)]
  )
  await redis.incr(`kbqa:kb-version:${kb.id}`)
  await audit({
    userId: user.id,
    kbId: kb.id,
    action: 'kb.settings.update',
    detail: settings,
    ip: clientIp(event)
  })
  return { kb: await getKbForUser(user, kb.id) }
})
