import { loginInputSchema } from '@kbqa/shared'
import { defineEventHandler, readBody } from 'h3'
import { audit } from '../../utils/ops/audit'
import { appPool } from '../../utils/core/db'
import {
  assertSameOrigin,
  clientIp,
  issueSession,
  serializeUser,
  verifyPassword,
  type UserRow
} from '../../utils/security/auth'
import { apiError } from '../../utils/core/http'
import { rateLimit } from '../../utils/core/redis'
import { parseInput } from '../../utils/core/validate'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const ip = clientIp(event)
  const input = parseInput(loginInputSchema, await readBody(event))

  if (!(await rateLimit(`kbqa:rate:login:${ip}:${input.username.toLowerCase()}`, 10, 300))) {
    apiError('RATE_LIMITED', '登录尝试过于频繁，请稍后再试', 429)
  }

  const result = await appPool.query<UserRow>(
    `SELECT * FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($1) LIMIT 1`,
    [input.username]
  )
  const user = result.rows[0]
  if (!user || !(await verifyPassword(user.password_hash, input.password))) {
    apiError('AUTH_REQUIRED', '用户名或密码不正确', 401)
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
    action: 'auth.login',
    detail: { username: user.username },
    ip
  })

  return { user: serializeUser(user) }
})
