import { describe, expect, it } from 'vitest'
import { evalRunSettingsSchema } from './eval'

describe('eval run settings', () => {
  it('accepts retrieval overrides', () => {
    const settings = evalRunSettingsSchema.parse({
      topK: 12,
      candidateLimit: 60,
      rerankEnabled: false
    })
    expect(settings.rerankEnabled).toBe(false)
  })

  it('rejects out-of-range values', () => {
    expect(() => evalRunSettingsSchema.parse({ topK: 0 })).toThrow()
    expect(() => evalRunSettingsSchema.parse({ candidateLimit: 5 })).toThrow()
  })
})
