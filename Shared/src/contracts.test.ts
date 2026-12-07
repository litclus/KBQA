import { describe, expect, it } from 'vitest'
import { crawlRecipeSchema, crawlTargetSchema, updateCrawlTargetInputSchema } from './crawl'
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

  it('accepts per-kb generation overrides within bounds', () => {
    const settings = kbSettingsSchema.parse({
      model: 'deepseek-chat',
      temperature: 0.3,
      maxTokens: 2048,
      systemPrompt: '先给结论'
    })
    expect(settings.temperature).toBe(0.3)
    expect(() => kbSettingsSchema.parse({ temperature: 1.5 })).toThrow()
    expect(() => kbSettingsSchema.parse({ maxTokens: 10 })).toThrow()
  })
})

describe('crawl schedule contract', () => {
  it('accepts a schedule interval and target flags', () => {
    const input = updateCrawlTargetInputSchema.parse({ scheduleMinutes: 60, enabled: true })
    expect(input.scheduleMinutes).toBe(60)
    expect(updateCrawlTargetInputSchema.parse({ scheduleMinutes: null }).scheduleMinutes).toBeNull()
    expect(() => updateCrawlTargetInputSchema.parse({ scheduleMinutes: 0 })).toThrow()
  })

  it('exposes schedule fields on a target', () => {
    const target = crawlTargetSchema.parse({
      id: '00000000-0000-0000-0000-000000000001',
      kbId: '00000000-0000-0000-0000-000000000002',
      name: 'docs',
      recipe: { seedUrls: ['https://example.com'] },
      scheduleMinutes: 30,
      nextRunAt: '2026-01-01T00:00:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z'
    })
    expect(target.scheduleMinutes).toBe(30)
    expect(target.nextRunAt).toContain('2026')
  })
})
