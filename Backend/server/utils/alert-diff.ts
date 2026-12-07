export interface AlertStateItem {
  title: string
  severity: string
}

export function diffAlerts<T extends { id: string }>(
  previous: Record<string, AlertStateItem>,
  current: T[]
): { fresh: T[]; recovered: Array<{ id: string } & AlertStateItem> } {
  const currentIds = new Set(current.map((alert) => alert.id))
  const fresh = current.filter((alert) => !previous[alert.id])
  const recovered = Object.entries(previous)
    .filter(([id]) => !currentIds.has(id))
    .map(([id, value]) => ({ id, ...value }))
  return { fresh, recovered }
}

export function toAlertState<T extends { id: string; title: string; severity: string }>(
  alerts: T[]
): Record<string, AlertStateItem> {
  return Object.fromEntries(
    alerts.map((alert) => [alert.id, { title: alert.title, severity: alert.severity }])
  )
}
