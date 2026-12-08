import { createHash, randomBytes } from 'node:crypto'
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2'
import { SignJWT, jwtVerify } from 'jose'
import type { Request, Response } from 'express'
import { appPool } from '../core/db'
import { boolEnv, env, intEnv, isProd } from '../config/env'
import { apiError } from '../core/http'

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

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie
  if (!header) return null
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    if (part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim())
    }
  }
  return null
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

export async function verifyAccessToken(
  token: string
): Promise<{ sub: string; role: string } | null> {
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

export async function issueSession(res: Response, user: AuthUser): Promise<void> {
  const accessTtl = intEnv('ACCESS_TOKEN_TTL_MINUTES', 30) * 60
  const refreshTtl = intEnv('REFRESH_TOKEN_TTL_DAYS', 30) * 24 * 60 * 60
  const access = await signAccessToken(user)
  const refresh = await createRefreshToken(user.id)
  res.cookie(ACCESS_COOKIE, access, cookieOptions(accessTtl * 1000))
  res.cookie(REFRESH_COOKIE, refresh, cookieOptions(refreshTtl * 1000))
}

export async function rotateSession(req: Request, res: Response): Promise<UserRow> {
  const token = readCookie(req, REFRESH_COOKIE)
  if (!token) apiError('AUTH_REQUIRED', '缺少刷新令牌', 401)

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
  if (!user) apiError('AUTH_REQUIRED', '刷新令牌无效或已过期', 401)

  await appPool.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1`, [
    hashToken(token)
  ])
  await issueSession(res, {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    createdAt: user.created_at
  })
  return user
}

export async function revokeSession(req: Request, res: Response): Promise<void> {
  const token = readCookie(req, REFRESH_COOKIE)
  if (token) {
    await appPool
      .query(`UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1`, [hashToken(token)])
      .catch(() => undefined)
  }
  res.clearCookie(ACCESS_COOKIE, { path: '/' })
  res.clearCookie(REFRESH_COOKIE, { path: '/' })
}

export async function getUserFromRequest(req: Request): Promise<UserRow | null> {
  const bearerHeader = req.headers.authorization
  const bearer = bearerHeader?.startsWith('Bearer ') ? bearerHeader.slice(7) : null
  const token = bearer ?? readCookie(req, ACCESS_COOKIE) ?? null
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

export async function requireUser(req: Request): Promise<UserRow> {
  const user = await getUserFromRequest(req)
  if (!user) apiError('AUTH_REQUIRED', '请先登录', 401)
  return user
}

export async function requireAdmin(req: Request): Promise<UserRow> {
  const user = await requireUser(req)
  if (user.api_key_id) {
    apiError('FORBIDDEN', 'API Key 不能访问管理端接口', 403)
  }
  if (user.role !== 'admin') apiError('FORBIDDEN', '需要管理员权限', 403)
  return user
}

export function assertSameOrigin(req: Request): void {
  if (!isProd) return
  const origin = req.headers.origin
  if (!origin) return
  const host = req.headers.host
  try {
    if (new URL(origin).host !== host) {
      apiError('FORBIDDEN', '非法请求来源', 403)
    }
  } catch {
    apiError('FORBIDDEN', '非法请求来源', 403)
  }
}

export function clientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for']
  const value = Array.isArray(forwarded) ? forwarded[0] : forwarded
  return (
    value?.split(',')[0]?.trim() ||
    (typeof req.headers['x-real-ip'] === 'string' ? req.headers['x-real-ip'] : undefined) ||
    req.socket.remoteAddress ||
    'unknown'
  )
}
