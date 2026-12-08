import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import svgCaptcha from 'svg-captcha'
import { redis } from '../core/redis'

const TTL_SECONDS = 300

function digest(value: string): string {
  return createHash('sha256').update(value.trim().toLowerCase()).digest('hex')
}

export async function createCaptcha(): Promise<{ id: string; svg: string; expiresIn: number }> {
  const captcha = svgCaptcha.create({
    size: 4,
    noise: 2,
    color: true,
    background: '#f3f4f6',
    ignoreChars: '0oO1ilI',
    width: 140,
    height: 48
  })
  const id = randomUUID()
  await redis.set(`kbqa:captcha:${id}`, digest(captcha.text), 'EX', TTL_SECONDS)
  return { id, svg: captcha.data, expiresIn: TTL_SECONDS }
}

export async function verifyCaptcha(id: string, text: string): Promise<boolean> {
  const key = `kbqa:captcha:${id}`
  const stored = await redis.get(key)
  if (!stored) return false
  await redis.del(key)
  const provided = Buffer.from(digest(text), 'hex')
  const expected = Buffer.from(stored, 'hex')
  if (provided.length !== expected.length) return false
  return timingSafeEqual(provided, expected)
}
