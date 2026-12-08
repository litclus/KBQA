import { describe, expect, it } from 'vitest'
import { requiredScope } from './kb'

describe('API key scope mapping', () => {
  it('maps viewer/allowed-read routes to kb:read', () => {
    expect(requiredScope(['owner', 'editor', 'viewer'])).toBe('kb:read')
  })

  it('maps editor writes to kb:write', () => {
    expect(requiredScope(['owner', 'editor'])).toBe('kb:write')
  })

  it('maps owner-only actions to kb:admin', () => {
    expect(requiredScope(['owner'])).toBe('kb:admin')
  })
})
