import type { TextCitation } from './api/types.js'
import { currentKbId } from './kb.js'
import * as db from './chat/db.js'
import type { AssistantMessage, Message, Session, UserMessage } from './chat/types.js'

type ServerSession = {
  id: string
  title: string
  createdAt: string
  updatedAt: string
}

type ServerMessage = {
  id: string
  role: 'user' | 'assistant'
  content: string
  sources?: Array<{ url?: string; title?: string }> | null
  createdAt: string
}

const headers = { 'content-type': 'application/json' }

const citations = (sources: ServerMessage['sources']): TextCitation[] =>
  (sources ?? []).map((source) => ({
    type: 'web_search_result_location',
    url: source.url ?? '',
    title: source.title ?? null,
    cited_text: '',
    encrypted_index: ''
  }))

const toMessage = (message: ServerMessage): Message => {
  const createdAt = Date.parse(message.createdAt)
  if (message.role === 'user') {
    const user: UserMessage = {
      id: message.id,
      role: 'user',
      content: message.content,
      files: [],
      createdAt
    }
    return user
  }
  const assistant: AssistantMessage = {
    id: message.id,
    role: 'assistant',
    createdAt,
    model: null,
    prefix: false,
    status: 'done',
    blocks: [
      {
        type: 'text',
        text: message.content,
        citations: citations(message.sources)
      }
    ]
  }
  return assistant
}

export const ensureServerSession = async (id: string, title: string, kbId?: string) => {
  const kb = kbId ?? currentKbId()
  if (!kb) return
  await fetch(`/api/kbs/${kb}/sessions`, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify({ id, title: title || '新对话' })
  }).catch(() => undefined)
}

export const syncServerSessions = async (kbId?: string) => {
  const kb = kbId ?? currentKbId()
  if (!kb) return
  const response = await fetch(`/api/kbs/${kb}/sessions?limit=100`, {
    credentials: 'include'
  }).catch(() => null)
  if (!response?.ok) return
  const body = (await response.json().catch(() => ({}))) as { sessions?: ServerSession[] }
  for (const summary of body.sessions ?? []) {
    if (await db.loadSession(summary.id)) continue
    const messageResponse = await fetch(`/api/kbs/${kb}/sessions/${summary.id}`, {
      credentials: 'include'
    }).catch(() => null)
    if (!messageResponse?.ok) continue
    const messageBody = (await messageResponse.json().catch(() => ({}))) as {
      messages?: ServerMessage[]
    }
    const messages = (messageBody.messages ?? []).map(toMessage)
    const session: Session = {
      id: summary.id,
      title: summary.title,
      createdAt: Date.parse(summary.createdAt),
      updatedAt: Date.parse(summary.updatedAt),
      kbId: kb,
      messages,
      rootMessageId: messages[0]?.id ?? null
    }
    await db.saveSession(session).catch(() => undefined)
  }
}

export const deleteServerSession = async (id: string, kbId?: string) => {
  const kb = kbId ?? currentKbId()
  if (!kb) return
  await fetch(`/api/kbs/${kb}/sessions/${id}`, {
    method: 'DELETE',
    credentials: 'include'
  }).catch(() => undefined)
}

export const renameServerSession = async (id: string, title: string, kbId?: string) => {
  const kb = kbId ?? currentKbId()
  if (!kb) return
  await fetch(`/api/kbs/${kb}/sessions/${id}`, {
    method: 'PATCH',
    headers,
    credentials: 'include',
    body: JSON.stringify({ title })
  }).catch(() => undefined)
}
