export function env(name: string, fallback = ''): string {
  const value = process.env[name]
  return value === undefined || value === '' ? fallback : value
}

export function intEnv(name: string, fallback: number): number {
  const parsed = Number.parseInt(env(name), 10)
  return Number.isFinite(parsed) ? parsed : fallback
}

export const DATABASE_URL = env('DATABASE_URL', 'postgres://kbqa:kbqa@localhost:5432/kbqa')
export const APP_DATABASE_URL = env('APP_DATABASE_URL', 'postgres://kbqa_app:kbqa_app@localhost:5432/kbqa')
export const REDIS_URL = env('REDIS_URL', 'redis://localhost:6379')
export const ARTIFACTS_DIR = env('ARTIFACTS_DIR', './data/artifacts')

export function assertWorkerConfig(): void {
  if (env('NODE_ENV') !== 'production') return
  if (!env('STATE_ENC_KEY')) {
    throw new Error('STATE_ENC_KEY is required for the crawler in production')
  }
}
export const CRAWL_USER_AGENT = env(
  'CRAWL_USER_AGENT',
  'KBQA-Crawler/0.1 (+https://github.com/litclus/KBQA)'
)
