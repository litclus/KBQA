export interface EvalDetailItem {
  caseId: string
  question: string
  hit: boolean
  expectedUrl?: string | null
  expectedTitle?: string | null
}

export interface EvalComparisonRow {
  caseId: string
  question: string
  baseHit: boolean
  targetHit: boolean
  change: 'improved' | 'regressed' | 'same'
}

export interface EvalComparison {
  base: { hits: number; total: number; hitRate: number }
  target: { hits: number; total: number; hitRate: number }
  delta: number
  improved: number
  regressed: number
  unchanged: number
  rows: EvalComparisonRow[]
}

function rate(hits: number, total: number): number {
  return total ? hits / total : 0
}

export function compareEvalDetails(
  baseDetails: EvalDetailItem[],
  targetDetails: EvalDetailItem[]
): EvalComparison {
  const baseMap = new Map(baseDetails.map((item) => [item.caseId, item]))
  const targetMap = new Map(targetDetails.map((item) => [item.caseId, item]))

  const caseIds = [
    ...targetDetails.map((item) => item.caseId),
    ...baseDetails.map((item) => item.caseId).filter((id) => !targetMap.has(id))
  ]

  const rows: EvalComparisonRow[] = caseIds.map((caseId) => {
    const base = baseMap.get(caseId)
    const target = targetMap.get(caseId)
    const baseHit = base?.hit ?? false
    const targetHit = target?.hit ?? false
    return {
      caseId,
      question: target?.question ?? base?.question ?? caseId,
      baseHit,
      targetHit,
      change: baseHit === targetHit ? 'same' : targetHit ? 'improved' : 'regressed'
    }
  })

  const baseHits = baseDetails.filter((item) => item.hit).length
  const targetHits = targetDetails.filter((item) => item.hit).length
  const improved = rows.filter((row) => row.change === 'improved').length
  const regressed = rows.filter((row) => row.change === 'regressed').length

  return {
    base: {
      hits: baseHits,
      total: baseDetails.length,
      hitRate: rate(baseHits, baseDetails.length)
    },
    target: {
      hits: targetHits,
      total: targetDetails.length,
      hitRate: rate(targetHits, targetDetails.length)
    },
    delta: rate(targetHits, targetDetails.length) - rate(baseHits, baseDetails.length),
    improved,
    regressed,
    unchanged: rows.length - improved - regressed,
    rows
  }
}
