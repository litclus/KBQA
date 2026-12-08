export type WebhookFormat = 'generic' | 'slack' | 'dingtalk' | 'feishu'

export interface WebhookMeta {
  status: string
  alerts: unknown[]
  recovered: string[]
  checkedAt: string
}

export function buildWebhookPayload(
  format: string,
  text: string,
  meta: WebhookMeta
): Record<string, unknown> {
  const normalized = format.trim().toLowerCase()
  if (normalized === 'dingtalk') {
    return { msgtype: 'text', text: { content: text } }
  }
  if (normalized === 'feishu') {
    return { msg_type: 'text', content: { text } }
  }
  if (normalized === 'slack') {
    return { text }
  }
  return {
    text,
    status: meta.status,
    alerts: meta.alerts,
    recovered: meta.recovered,
    checkedAt: meta.checkedAt
  }
}
