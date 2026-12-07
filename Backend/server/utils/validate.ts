import { createError } from 'h3'
import type { ZodType } from 'zod'

export function parseInput<T>(schema: ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data)
  if (!result.success) {
    const message = result.error.issues[0]?.message ?? '请求参数不正确'
    throw createError({
      statusCode: 400,
      statusMessage: message,
      data: { issues: result.error.issues }
    })
  }
  return result.data
}
