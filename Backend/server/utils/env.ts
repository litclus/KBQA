export function env(name: string, fallback = ''): string {
  const value = process.env[name]
  return value === undefined || value === '' ? fallback : value
}

export function intEnv(name: string, fallback: number): number {
  const parsed = Number.parseInt(env(name, ''), 10)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function boolEnv(name: string, fallback: boolean): boolean {
  const value = env(name, '').toLowerCase()
  if (!value) return fallback
  return value === '1' || value === 'true' || value === 'yes'
}

export const isProd = env('NODE_ENV') === 'production'

export function assertProductionConfig(): void {
  if (!isProd) return
  const required = ['JWT_SECRET', 'SESSION_SECRET', 'APP_DB_PASSWORD', 'STATE_ENC_KEY', 'MCP_TOKEN']
  const missing = required.filter((name) => !env(name))
  if (missing.length) {
    throw new Error(`Missing required production configuration: ${missing.join(', ')}`)
  }
  if (env('JWT_SECRET').length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters in production')
  }
}

export function publicBaseUrl(): string {
  return env('PUBLIC_BASE_URL', 'http://localhost:3000').replace(/\/$/, '')
}
