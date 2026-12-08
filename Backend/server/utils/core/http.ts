import { HttpException } from '@nestjs/common'
import { paginationQuerySchema, pageMeta, type ApiErrorCode } from '@kbqa/shared'

export { pageMeta }

/** API error carrying the public error code used by the frontend and E2E. */
export class ApiException extends HttpException {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
    statusCode: number,
    readonly details?: unknown
  ) {
    super({ data: { code, message, details } }, statusCode)
  }
}

export function apiError(
  code: ApiErrorCode,
  message: string,
  statusCode: number,
  details?: unknown
): never {
  throw new ApiException(code, message, statusCode, details)
}

export function pagination(query: unknown) {
  const parsed = paginationQuerySchema.safeParse(query ?? {})
  if (!parsed.success) {
    apiError('VALIDATION_FAILED', '分页参数不正确', 400, parsed.error.issues)
  }
  return parsed.data
}

export function paginated<T>(items: T[], total: number, limit: number, offset: number) {
  return { items, pagination: pageMeta(total, limit, offset) }
}
