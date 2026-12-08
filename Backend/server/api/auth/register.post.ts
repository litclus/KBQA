import { registerInputSchema, type UserPublic } from '@kbqa/shared'
import { defineEventHandler, readBody } from 'h3'
import { audit } from '../../utils/ops/audit'
import { appPool } from '../../utils/core/db'
import {
  assertSameOrigin,
  clientIp,
  hashPassword,
  issueSession,
  serializeUser,
  type UserRow
} from '../../utils/security/auth'
import { verifyCaptcha } from '../../utils/security/captcha'
import { boolEnv } from '../../utils/config/env'
import { apiError } from '../../utils/core/http'
import { rateLimit } from '../../utils/core/redis'
import { parseInput } from '../../utils/core/validate'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const ip = clientIp(event)
  if (!(await rateLimit(`kbqa:rate:register:${ip}`, 10, 300))) {
    apiError('RATE_LIMITED', '注册请求过于频繁', 429)
  }

  const input = parseInput(registerInputSchema, await readBody(event))

  if (!(await verifyCaptcha(input.captchaId, input.captchaText))) {
    apiError('VALIDATION_FAILED', '图形验证码不正确或已过期', 400)
  }

  const passwordHash = await hashPassword(input.password)
  const client = await appPool.connect()
  let user: UserRow
  try {
    await client.query('BEGIN')
    // Serialize first-user bootstrap so concurrent registrations cannot both
    // observe an empty users table and become admin.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('kbqa:first-admin'))`)

    const existing = await client.query(
      `SELECT 1 FROM users WHERE lower(username) = lower($1) OR ($2 <> '' AND lower(email) = lower($2))`,
      [input.username, input.email || '']
    )
    if (existing.rowCount) {
      apiError('CONFLICT', '用户名或邮箱已被注册', 409)
    }

    const count = await client.query<{ count: string }>(`SELECT count(*)::text AS count FROM users`)
    const isFirst = Number(count.rows[0]?.count ?? 0) === 0
    const role = isFirst && boolEnv('BOOTSTRAP_FIRST_ADMIN', true) ? 'admin' : 'user'

    const result = await client.query<UserRow>(
      `INSERT INTO users (username, email, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [input.username, input.email || null, passwordHash, role]
    )
    user = result.rows[0]!
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    if ((error as { code?: string }).code === '23505') {
      apiError('CONFLICT', '用户名或邮箱已被注册', 409)
    }
    throw error
  } finally {
    client.release()
  }

  await issueSession(event, {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    createdAt: user.created_at
  })
  await audit({
    userId: user.id,
    action: 'auth.register',
    detail: { username: user.username, role: user.role },
    ip
  })

  return { user: serializeUser(user) satisfies UserPublic }
})
