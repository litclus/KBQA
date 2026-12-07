import { defineEventHandler, setHeader } from 'h3'
import { createCaptcha } from '../../utils/captcha'
import { clientIp, assertSameOrigin } from '../../utils/auth'
import { apiError } from '../../utils/http'
import { rateLimit } from '../../utils/redis'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const ip = clientIp(event)
  if (!(await rateLimit(`kbqa:rate:captcha:${ip}`, 30, 60))) {
    apiError('RATE_LIMITED', '请求过于频繁，请稍后再试', 429)
  }
  setHeader(event, 'cache-control', 'no-store')
  return await createCaptcha()
})
