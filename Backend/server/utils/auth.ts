import { createHash, randomBytes } from 'node:crypto'
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2'
import { SignJWT, jwtVerify } from 'jose'
import type { H3Event } from 'h3'
import {
  createError,
  deleteCookie,
  getCookie,
  getHeader,
  setCookie
} from 'h3'
import { appPool } from './db'
import { boolEnv, env, intEnv, isProd } from './env'

export interface UserRow {
  id: string
  username: string
  email: string | null
  password_hash: string
  role: 'user' | 'admin'
  created_at: Date
  updated_at: Date
  /** Set only when the request was authenticated with an API key. */
  api_key_id?: string
  api_key_kb_id?: string | null
  api_key_scopes?: string[] | null
}

export interface AuthUser {
  id: string
  username: string
  email: string | null
  role: 'user' | 'admin'
  createdAt: Date
}

const ACCESS_COOKIE = 'kbqa_at'
const REFRESH_COOKIE = 'kbqa_rt'
const encoder = new TextEncoder()

function jwtSecret(): Uint8Array {
  return encoder.encode(env('JWT_SECRET', 'dev-only-change-me-please-use-a-long-random-string'))
}

function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: boolEnv('COOKIE_SECURE', isProd),
    path: '/',
    maxAge
  }
}

export async function hashPassword(password: string): Promise<string> {
  return argonHash(password)
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argonVerify(hash, password)
  } catch {
    return false
  }
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export async function signAccessToken(user: AuthUser): Promise<string> {
  const ttl = intEnv('ACCESS_TOKEN_TTL_MINUTES', 30)
  return new SignJWT({ role: user.role, username: user.username })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${ttl}m`)
    .sign(jwtSecret())
}

export async function verifyAccessToken(token: string): Promise<{ sub: string; role: string } | null> {
  try {
    const { payload } = await jwtVerify(token, jwtSecret())
    if (!payload.sub) return null
    return { sub: payload.sub, role: String(payload.role ?? 'user') }
  } catch {
    return null
  }
}

export function serializeUser(user: UserRow | AuthUser): {
  id: string
  username: string
  email: string | null
  role: 'user' | 'admin'
  createdAt: string
} {
  const createdAt = 'createdAt' in user ? user.createdAt : user.created_at
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    createdAt: (createdAt instanceof Date ? createdAt : new Date(createdAt)).toISOString()
  }
}

async function createRefreshToken(userId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  const days = intEnv('REFRESH_TOKEN_TTL_DAYS', 30)
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000)
  await appPool.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
    [userId, hashToken(token), expiresAt]
  )
  return token
}

export async function issueSession(event: H3Event, user: AuthUser): Promise<void> {
  const accessTtl = intEnv('ACCESS_TOKEN_TTL_MINUTES', 30) * 60
  const refreshTtl = intEnv('REFRESH_TOKEN_TTL_DAYS', 30) * 24 * 60 * 60
  const access = await signAccessToken(user)
  const refresh = await createRefreshToken(user.id)
  setCookie(event, ACCESS_COOKIE, access, cookieOptions(accessTtl))
  setCookie(event, REFRESH_COOKIE, refresh, cookieOptions(refreshTtl))
}

export async function rotateSession(event: H3Event): Promise<UserRow> {
  const token = getCookie(event, REFRESH_COOKIE)
  if (!token) throw createError({ statusCode: 401, statusMessage: '缺少刷新令牌' })

  const result = await appPool.query<UserRow>(
    `SELECT u.*
       FROM refresh_tokens rt
       JOIN users u ON u.id = rt.user_id
      WHERE rt.token_hash = $1
        AND rt.revoked_at IS NULL
        AND rt.expires_at > now()`,
    [hashToken(token)]
  )
  const user = result.rows[0]
  if (!user) throw createError({ statusCode: 401, statusMessage: '刷新令牌无效或已过期' })

  await appPool.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1`, [
    hashToken(token)
  ])
  await issueSession(event, {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    createdAt: user.created_at
  })
  return user
}

export async function revokeSession(event: H3Event): Promise<void> {
  const token = getCookie(event, REFRESH_COOKIE)
  if (token) {
    await appPool
      .query(`UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1`, [hashToken(token)])
      .catch(() => undefined)
  }
  deleteCookie(event, ACCESS_COOKIE, { path: '/' })
  deleteCookie(event, REFRESH_COOKIE, { path: '/' })
}

export async function getUserFromEvent(event: H3Event): Promise<UserRow | null> {
  const bearerHeader = getHeader(event, 'authorization')
  const bearer = bearerHeader?.startsWith('Bearer ') ? bearerHeader.slice(7) : null
  const token = bearer ?? getCookie(event, ACCESS_COOKIE) ?? null
  if (!token) return null

  const payload = await verifyAccessToken(token)
  if (payload) {
    const result = await appPool.query<UserRow>(`SELECT * FROM users WHERE id = $1`, [payload.sub])
    return result.rows[0] ?? null
  }

  // API keys are accepted only via Authorization: Bearer, never via cookies.
  if (bearer) {
    const result = await appPool.query<UserRow>(
      `SELECT u.*, k.id AS api_key_id, k.kb_id AS api_key_kb_id, k.scopes AS api_key_scopes
         FROM api_keys k
         JOIN users u ON u.id = k.user_id
        WHERE k.key_hash = $1
          AND k.revoked_at IS NULL
          AND (k.expires_at IS NULL OR k.expires_at > now())
        LIMIT 1`,
      [hashToken(bearer)]
    )
    const user = result.rows[0]
    if (user) {
      await appPool
        .query(`UPDATE api_keys SET last_used_at = now() WHERE key_hash = $1`, [hashToken(bearer)])
        .catch(() => undefined)
      return user
    }
  }

  return null
}

export async function requireUser(event: H3Event): Promise<UserRow> {
  const user = await getUserFromEvent(event)
  if (!user) throw createError({ statusCode: 401, statusMessage: '请先登录' })
  return user
}

export async function requireAdmin(event: H3Event): Promise<UserRow> {
  const user = await requireUser(event)
  if (user.api_key_id) {
    throw createError({ statusCode: 403, statusMessage: 'API Key 不能访问管理端接口' })
  }
  if (user.role !== 'admin') throw createError({ statusCode: 403, statusMessage: '需要管理员权限' })
  return user
}

export function assertSameOrigin(event: H3Event): void {
  if (!isProd) return
  const origin = getHeader(event, 'origin')
  if (!origin) return
  const host = getHeader(event, 'host')
  try {
    if (new URL(origin).host !== host) {
      throw createError({ statusCode: 403, statusMessage: '非法请求来源' })
    }
  } catch {
    throw createError({ statusCode: 403, statusMessage: '非法请求来源' })
  }
}

export function clientIp(event: H3Event): string {
  return (
    getHeader(event, 'x-forwarded-for')?.split(',')[0]?.trim() ||
    getHeader(event, 'x-real-ip') ||
    event.node.req.socket.remoteAddress ||
    'unknown'
  )
}
