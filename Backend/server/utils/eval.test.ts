import { describe, expect, it } from 'vitest'
import { compareEvalDetails } from './eval'

describe('eval comparison', () => {
  it('classifies improved, regressed and unchanged cases', () => {
    const base = [
      { caseId: 'a', question: 'A', hit: true },
      { caseId: 'b', question: 'B', hit: false },
      { caseId: 'c', question: 'C', hit: true }
    ]
    const target = [
      { caseId: 'a', question: 'A', hit: false },
      { caseId: 'b', question: 'B', hit: true },
      { caseId: 'c', question: 'C', hit: true }
    ]
    const result = compareEvalDetails(base, target)
    expect(result.base.hits).toBe(2)
    expect(result.target.hits).toBe(2)
    expect(result.improved).toBe(1)
    expect(result.regressed).toBe(1)
    expect(result.unchanged).toBe(1)
    expect(result.rows.find((row) => row.caseId === 'a')?.change).toBe('regressed')
    expect(result.rows.find((row) => row.caseId === 'b')?.change).toBe('improved')
  })

  it('includes cases that only exist on one side', () => {
    const result = compareEvalDetails(
      [{ caseId: 'a', question: 'A', hit: true }],
      [{ caseId: 'b', question: 'B', hit: false }]
    )
    expect(result.rows).toHaveLength(2)
    expect(result.rows.find((row) => row.caseId === 'a')?.change).toBe('regressed')
    expect(result.rows.find((row) => row.caseId === 'b')?.change).toBe('same')
  })

  it('reports zero rates for empty runs', () => {
    const result = compareEvalDetails([], [])
    expect(result.base.hitRate).toBe(0)
    expect(result.target.hitRate).toBe(0)
    expect(result.delta).toBe(0)
  })
})
