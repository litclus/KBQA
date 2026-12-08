import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { env } from './env'

function key(): Buffer {
  return createHash('sha256').update(env('STATE_ENC_KEY', 'kbqa-dev-state-key')).digest()
}

export function encryptSecret(value: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${data.toString('base64url')}`
}

export function decryptSecret(value: string): string {
  const [version, ivText, tagText, dataText] = value.split('.')
  if (version !== 'v1' || !ivText || !tagText || !dataText) {
    throw new Error('invalid encrypted secret')
  }
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(ivText, 'base64url'))
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'))
  return Buffer.concat([
    decipher.update(Buffer.from(dataText, 'base64url')),
    decipher.final()
  ]).toString('utf8')
}
