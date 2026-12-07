import { z } from 'zod'
import { defineEventHandler, readBody } from 'h3'
import { audit } from '../../../utils/audit'
import { assertSameOrigin, clientIp, requireAdmin } from '../../../utils/auth'
import { apiError, requireRouteParam } from '../../../utils/http'
import { updateProvider, type ProviderName } from '../../../utils/providers'
import { parseInput } from '../../../utils/validate'

const inputSchema = z.object({
  apiKey: z.string().max(300).nullable().optional(),
  baseUrl: z.string().max(300).optional(),
  model: z.string().max(120).optional(),
  voice: z.string().max(40).optional(),
  session: z.string().max(120).optional()
})

const SUPPORTED: ProviderName[] = ['completions', 'tts']

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireAdmin(event)
  const provider = requireRouteParam(event, 'provider') as ProviderName
  if (!SUPPORTED.includes(provider)) {
    apiError('VALIDATION_FAILED', '不支持的 provider', 400)
  }
  const input = parseInput(inputSchema, (await readBody(event)) ?? {})
  const providerConfig = await updateProvider(provider, input)
  await audit({
    userId: user.id,
    action: 'admin.provider.update',
    detail: {
      provider,
      hasApiKey: providerConfig.hasApiKey,
      baseUrl: providerConfig.baseUrl,
      model: providerConfig.model,
      voice: providerConfig.voice
    },
    ip: clientIp(event)
  })
  return { provider: providerConfig }
})
