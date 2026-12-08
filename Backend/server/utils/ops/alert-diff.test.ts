import { describe, expect, it } from 'vitest'
import { diffAlerts, toAlertState } from './alert-diff'

const alert = (id: string, title = id) => ({
  id,
  title,
  severity: 'warning' as const,
  detail: '',
  value: 1,
  threshold: 0
})

describe('alert state diff', () => {
  it('reports fresh and recovered alerts', () => {
    const previous = {
      a: { title: 'A', severity: 'warning' },
      b: { title: 'B', severity: 'warning' }
    }
    const current = [alert('b'), alert('c')]
    const result = diffAlerts(previous, current)
    expect(result.fresh.map((item) => item.id)).toEqual(['c'])
    expect(result.recovered.map((item) => item.id)).toEqual(['a'])
  })

  it('keeps only current alerts in the next state', () => {
    const state = toAlertState([alert('x'), alert('y')])
    expect(Object.keys(state).sort()).toEqual(['x', 'y'])
    expect(state.x).toEqual({ title: 'x', severity: 'warning' })
  })

  it('treats an empty previous state as all fresh', () => {
    const result = diffAlerts({}, [alert('a'), alert('b')])
    expect(result.fresh).toHaveLength(2)
    expect(result.recovered).toHaveLength(0)
  })
})
