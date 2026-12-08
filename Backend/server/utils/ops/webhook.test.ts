import { describe, expect, it } from 'vitest'
import { buildWebhookPayload } from './webhook'

const meta = { status: 'warning', alerts: [{ id: 'a' }], recovered: ['b'], checkedAt: 'now' }

describe('webhook payload formats', () => {
  it('builds a generic payload', () => {
    const payload = buildWebhookPayload('generic', 'line', meta)
    expect(payload.text).toBe('line')
    expect(payload.recovered).toEqual(['b'])
  })

  it('builds DingTalk and Feishu payloads', () => {
    expect(buildWebhookPayload('dingtalk', 'line', meta)).toEqual({
      msgtype: 'text',
      text: { content: 'line' }
    })
    expect(buildWebhookPayload('feishu', 'line', meta)).toEqual({
      msg_type: 'text',
      content: { text: 'line' }
    })
  })

  it('falls back to Slack-compatible text', () => {
    expect(buildWebhookPayload('slack', 'line', meta)).toEqual({ text: 'line' })
  })
})
