import { defineEventHandler } from 'h3'
import { adminPool } from '../utils/db'
import { redis } from '../utils/redis'

export default defineEventHandler(async () => {
  const [db, cache] = await Promise.allSettled([adminPool.query('select 1'), redis.ping()])
  return {
    ok: db.status === 'fulfilled' && cache.status === 'fulfilled',
    db: db.status === 'fulfilled',
    redis: cache.status === 'fulfilled',
    time: new Date().toISOString()
  }
})
