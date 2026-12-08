import type { ZodType } from 'zod'
import { apiError } from './http'

export function parseInput<T>(schema: ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data)
  if (!result.success) {
    const message = result.error.issues[0]?.message ?? '请求参数不正确'
    apiError('VALIDATION_FAILED', message, 400, result.error.issues)
  }
  return result.data
}
