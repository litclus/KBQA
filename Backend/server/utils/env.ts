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

export function publicBaseUrl(): string {
  return env('PUBLIC_BASE_URL', 'http://localhost:3000').replace(/\/$/, '')
}
