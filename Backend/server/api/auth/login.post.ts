import { loginInputSchema } from '@kbqa/shared'
import { createError, defineEventHandler, readBody } from 'h3'
import { audit } from '../../utils/audit'
import { appPool } from '../../utils/db'
import {
  assertSameOrigin,
  clientIp,
  issueSession,
  serializeUser,
  verifyPassword,
  type UserRow
} from '../../utils/auth'
import { rateLimit } from '../../utils/redis'
import { parseInput } from '../../utils/validate'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const ip = clientIp(event)
  const input = parseInput(loginInputSchema, await readBody(event))

  if (!(await rateLimit(`kbqa:rate:login:${ip}:${input.username.toLowerCase()}`, 10, 300))) {
    throw createError({ statusCode: 429, statusMessage: '登录尝试过于频繁，请稍后再试' })
  }

  const result = await appPool.query<UserRow>(
    `SELECT * FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($1) LIMIT 1`,
    [input.username]
  )
  const user = result.rows[0]
  if (!user || !(await verifyPassword(user.password_hash, input.password))) {
    throw createError({ statusCode: 401, statusMessage: '用户名或密码不正确' })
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
