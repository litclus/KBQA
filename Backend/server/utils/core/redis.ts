import { Redis } from 'ioredis'
import { env } from '../config/env'

export const redis = new Redis(env('REDIS_URL', 'redis://localhost:6379'), {
  maxRetriesPerRequest: 2,
  lazyConnect: false
})

redis.on('error', (error) => console.error('[redis]', error))

export async function getJson<T>(key: string): Promise<T | null> {
  const value = await redis.get(key)
  if (!value) return null
  try {
    return JSON.parse(value) as T
  } catch {
    return null
  }
}

export async function setJson(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds)
}

export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const count = await redis.incr(key)
  if (count === 1) await redis.expire(key, windowSeconds)
  return count <= limit
}

export async function bumpKbVersion(kbId: string): Promise<number> {
  return redis.incr(`kbqa:kb-version:${kbId}`)
}

export async function getKbVersion(kbId: string): Promise<string> {
  return (await redis.get(`kbqa:kb-version:${kbId}`)) ?? '0'
}
