import { adminQuery } from '../core/db'
import { env } from './env'
import { decryptSecret, encryptSecret } from './secret-box'

export type ProviderName = 'completions' | 'tts'

export interface ProviderConfig {
  apiKey?: string
  baseUrl?: string
  model?: string
  voice?: string
  session?: string
}

export type ProviderPatch = Omit<ProviderConfig, 'apiKey'> & { apiKey?: string | null }

export interface ProviderPublic {
  provider: ProviderName
  hasApiKey: boolean
  apiKeyMasked: string | null
  baseUrl: string
  model: string
  voice?: string
  session?: string
  source: 'database' | 'environment'
}

const LABELS: Record<ProviderName, string> = {
  completions: 'Completions',
  tts: 'TTS'
}

function defaults(provider: ProviderName): ProviderConfig {
  if (provider === 'tts') {
    return {
      apiKey: env('TTS_API_KEY'),
      baseUrl: env('TTS_BASE_URL', 'https://api.xiaomimimo.com/v1'),
      model: env('TTS_MODEL', 'mimo-v2.5-tts'),
      voice: env('TTS_VOICE', '冰糖')
    }
  }
  return {
    apiKey: env('COMPLETIONS_API_KEY'),
    baseUrl: env('COMPLETIONS_BASE_URL', 'https://api.openai.com/v1'),
    model: env('COMPLETIONS_MODEL', 'deepseek-chat'),
    session: env('COMPLETIONS_SESSION', 'kbqa-local')
  }
}

function mask(value: string): string {
  if (value.length <= 8) return '••••••••'
  return `${value.slice(0, 4)}••••${value.slice(-4)}`
}

async function readStored(provider: ProviderName): Promise<ProviderConfig | null> {
  const result = await adminQuery<{ config: ProviderConfig }>(
    `SELECT config FROM provider_settings WHERE provider = $1`,
    [provider]
  )
  const row = result.rows[0]
  if (!row) return null
  const config = { ...row.config }
  if (config.apiKey) {
    try {
      config.apiKey = decryptSecret(config.apiKey)
    } catch {
      config.apiKey = undefined
    }
  }
  return config
}

export async function getProviderConfig(provider: ProviderName): Promise<ProviderConfig> {
  const stored = await readStored(provider)
  return { ...defaults(provider), ...(stored ?? {}) }
}

export async function getProviderPublic(provider: ProviderName): Promise<ProviderPublic> {
  const stored = await readStored(provider)
  const effective = { ...defaults(provider), ...(stored ?? {}) }
  return {
    provider,
    hasApiKey: Boolean(effective.apiKey),
    apiKeyMasked: effective.apiKey ? mask(effective.apiKey) : null,
    baseUrl: effective.baseUrl ?? '',
    model: effective.model ?? '',
    voice: effective.voice,
    session: effective.session,
    source: stored ? 'database' : 'environment'
  }
}

export async function listProviders(): Promise<ProviderPublic[]> {
  return Promise.all((Object.keys(LABELS) as ProviderName[]).map((name) => getProviderPublic(name)))
}

export async function updateProvider(
  provider: ProviderName,
  patch: ProviderPatch
): Promise<ProviderPublic> {
  const stored = (await readStored(provider)) ?? {}
  const next: ProviderConfig = { ...stored }
  for (const key of ['baseUrl', 'model', 'voice', 'session'] as const) {
    const value = patch[key]
    if (value !== undefined) next[key] = value
  }
  if (patch.apiKey === null) {
    delete next.apiKey
  } else if (patch.apiKey !== undefined && patch.apiKey !== '') {
    next.apiKey = patch.apiKey
  }

  const serialized = {
    ...next,
    ...(next.apiKey ? { apiKey: encryptSecret(next.apiKey) } : { apiKey: undefined })
  }
  await adminQuery(
    `INSERT INTO provider_settings (provider, config, updated_at)
     VALUES ($1, $2::jsonb, now())
     ON CONFLICT (provider) DO UPDATE SET config = EXCLUDED.config, updated_at = now()`,
    [provider, JSON.stringify(serialized)]
  )
  return getProviderPublic(provider)
}
