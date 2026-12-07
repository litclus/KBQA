const startedAt = Date.now()

interface Counters {
  requests: number
  durationMs: number
  byStatus: Record<string, number>
}

const counters: Counters = {
  requests: 0,
  durationMs: 0,
  byStatus: {}
}

export function recordRequest(statusCode: number, durationMs: number): void {
  counters.requests += 1
  counters.durationMs += Math.max(0, durationMs)
  const key = `${Math.floor(statusCode / 100)}xx`
  counters.byStatus[key] = (counters.byStatus[key] ?? 0) + 1
}

export function metricsSnapshot() {
  return {
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    requests: counters.requests,
    durationMs: Math.round(counters.durationMs),
    byStatus: { ...counters.byStatus }
  }
}
