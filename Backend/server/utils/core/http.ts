import { createError, getQuery, getRouterParam, type H3Event } from 'h3'
import { paginationQuerySchema, pageMeta, type ApiErrorCode } from '@kbqa/shared'

export { pageMeta }

export function apiError(
  code: ApiErrorCode,
  message: string,
  statusCode: number,
  details?: unknown
): never {
  throw createError({
    statusCode,
    statusMessage: message,
    data: { code, message, details }
  })
}

export function requireRouteParam(event: H3Event, name: string): string {
  const value = getRouterParam(event, name)
  if (!value) apiError('VALIDATION_FAILED', `缺少路径参数 ${name}`, 400)
  return value
}

export function pagination(event: H3Event) {
  const parsed = paginationQuerySchema.safeParse(getQuery(event))
  if (!parsed.success) {
    apiError('VALIDATION_FAILED', '分页参数不正确', 400, parsed.error.issues)
  }
  return parsed.data
}

export function paginated<T>(items: T[], total: number, limit: number, offset: number) {
  return { items, pagination: pageMeta(total, limit, offset) }
}
