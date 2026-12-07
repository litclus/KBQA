import { z } from 'zod'

export const apiErrorCodeSchema = z.enum([
  'AUTH_REQUIRED',
  'FORBIDDEN',
  'NOT_FOUND',
  'VALIDATION_FAILED',
  'CONFLICT',
  'RATE_LIMITED',
  'INTERNAL'
])
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>

export const apiErrorSchema = z.object({
  code: apiErrorCodeSchema,
  message: z.string(),
  requestId: z.string().optional(),
  details: z.unknown().optional()
})
export type ApiErrorBody = z.infer<typeof apiErrorSchema>

export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0)
})
export type PaginationQuery = z.infer<typeof paginationQuerySchema>

export interface PageMeta {
  total: number
  limit: number
  offset: number
  hasMore: boolean
}

export function pageMeta(total: number, limit: number, offset: number): PageMeta {
  return { total, limit, offset, hasMore: offset + limit < total }
}
