import { describe, expect, it } from 'vitest'
import { apiErrorSchema, pageMeta, paginationQuerySchema } from './api'

describe('api error contract', () => {
  it('accepts a coded error body', () => {
    const body = apiErrorSchema.parse({
      code: 'VALIDATION_FAILED',
      message: 'bad input'
    })
    expect(body.code).toBe('VALIDATION_FAILED')
  })

  it('rejects an unknown error code', () => {
    expect(() => apiErrorSchema.parse({ code: 'OOPS', message: 'x' })).toThrow()
  })
})

describe('pagination contract', () => {
  it('applies safe defaults', () => {
    const query = paginationQuerySchema.parse({})
    expect(query.limit).toBe(50)
    expect(query.offset).toBe(0)
  })

  it('caps limit at 200 and coerces strings', () => {
    expect(paginationQuerySchema.parse({ limit: '200' }).limit).toBe(200)
    expect(() => paginationQuerySchema.parse({ limit: '201' })).toThrow()
  })

  it('reports whether more rows follow', () => {
    expect(pageMeta(120, 50, 0).hasMore).toBe(true)
    expect(pageMeta(50, 50, 0).hasMore).toBe(false)
    expect(pageMeta(120, 50, 100).hasMore).toBe(false)
  })
})
