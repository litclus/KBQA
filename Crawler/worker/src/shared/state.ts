import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { env } from './env'

const key = createHash('sha256')
  .update(env('STATE_ENC_KEY', env('SESSION_SECRET', 'kbqa-local-state-key')))
  .digest()

export function encryptState(value: unknown): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const plaintext = Buffer.from(JSON.stringify(value), 'utf8')
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`
}

export function decryptState(value: string): unknown {
  const [ivPart, tagPart, payloadPart] = value.split('.')
  if (!ivPart || !tagPart || !payloadPart) throw new Error('invalid encrypted state')
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivPart, 'base64url'))
  decipher.setAuthTag(Buffer.from(tagPart, 'base64url'))
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payloadPart, 'base64url')),
    decipher.final()
  ])
  return JSON.parse(decrypted.toString('utf8'))
}
