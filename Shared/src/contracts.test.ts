import { describe, expect, it } from 'vitest'
import { crawlRecipeSchema } from './crawl'
import { kbSettingsSchema, createKbInputSchema } from './kb'

describe('crawl recipe contract', () => {
  it('fills safe defaults and keeps private network opt-in off', () => {
    const recipe = crawlRecipeSchema.parse({ seedUrls: ['https://example.com/docs'] })
    expect(recipe.maxPages).toBe(100)
    expect(recipe.auth.mode).toBe('interactive')
    expect(recipe.allowPrivateNetwork).toBe(false)
    expect(recipe.documentPolicy.confirm).toBe(true)
  })

  it('rejects an empty seed list', () => {
    expect(() => crawlRecipeSchema.parse({ seedUrls: [] })).toThrow()
  })
})

describe('kb contracts', () => {
  it('validates a simple KB name', () => {
    expect(createKbInputSchema.parse({ name: 'Product docs' }).name).toBe('Product docs')
  })

  it('rejects invalid topK', () => {
    expect(() => kbSettingsSchema.parse({ topK: 99 })).toThrow()
  })
})
