import { Body, Controller, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common'
import type { Request, Response } from 'express'
import { loginInputSchema, registerInputSchema, type UserPublic } from '@kbqa/shared'
import { audit } from '../../../server/utils/ops/audit'
import { appPool } from '../../../server/utils/core/db'
import {
  assertSameOrigin,
  clientIp,
  hashPassword,
  issueSession,
  requireUser,
  revokeSession,
  rotateSession,
  serializeUser,
  verifyPassword,
  type UserRow
} from '../../../server/utils/security/auth'
import { apiError } from '../../../server/utils/core/http'
import { rateLimit } from '../../../server/utils/core/redis'
import { parseInput } from '../../../server/utils/core/validate'
import { verifyCaptcha, createCaptcha } from '../../../server/utils/security/captcha'
import { boolEnv } from '../../../server/utils/config/env'
import { SessionGuard, CurrentUser } from '../../common/auth'

@Controller('auth')
export class AuthController {
  @Get('captcha')
  async captcha(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertSameOrigin(req)
    const ip = clientIp(req)
    if (!(await rateLimit(`kbqa:rate:captcha:${ip}`, 30, 60))) {
      apiError('RATE_LIMITED', '验证码请求过于频繁，请稍后再试', 429)
    }
    res.setHeader('cache-control', 'no-store')
    return createCaptcha()
  }

  @Post('login')
  @HttpCode(200)
  async login(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    assertSameOrigin(req)
    const ip = clientIp(req)
    const input = parseInput(loginInputSchema, body)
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
    await issueSession(res, {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      createdAt: user.created_at
    })
    await audit({ userId: user.id, action: 'auth.login', detail: { username: user.username }, ip })
    return { user: serializeUser(user) }
  }

  @Post('register')
  @HttpCode(200)
  async register(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown
  ) {
    assertSameOrigin(req)
    const ip = clientIp(req)
    if (!(await rateLimit(`kbqa:rate:register:${ip}`, 10, 300))) {
      apiError('RATE_LIMITED', '注册请求过于频繁', 429)
    }
    const input = parseInput(registerInputSchema, body)
    if (!(await verifyCaptcha(input.captchaId, input.captchaText))) {
      apiError('VALIDATION_FAILED', '图形验证码不正确或已过期', 400)
    }

    const passwordHash = await hashPassword(input.password)
    const client = await appPool.connect()
    let user: UserRow
    try {
      await client.query('BEGIN')
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('kbqa:first-admin'))`)
      const existing = await client.query(
        `SELECT 1 FROM users WHERE lower(username) = lower($1) OR ($2 <> '' AND lower(email) = lower($2))`,
        [input.username, input.email || '']
      )
      if (existing.rowCount) apiError('CONFLICT', '用户名或邮箱已被注册', 409)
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

    await issueSession(res, {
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
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertSameOrigin(req)
    await revokeSession(req, res)
    return { ok: true }
  }

  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertSameOrigin(req)
    const user = await rotateSession(req, res)
    return { user: serializeUser(user) }
  }

  @Get('me')
  @UseGuards(SessionGuard)
  me(@CurrentUser() user: UserRow) {
    return { user: serializeUser(user) }
  }
}
