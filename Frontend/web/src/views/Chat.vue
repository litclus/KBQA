<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import type { ChatSession, Kb, Source } from '@kbqa/shared'
import { useAuthStore } from '../stores/auth'
import { api, ApiError } from '../lib/api'

interface Message {
  id: string
  role: 'user' | 'assistant'
  content: string
  sources: Source[]
  pending?: boolean
}

const auth = useAuthStore()
const kbs = ref<Kb[]>([])
const selectedKbId = ref('')
const sessions = ref<ChatSession[]>([])
const sessionId = ref('')
const messages = ref<Message[]>([])
const input = ref('')
const sending = ref(false)
const loadingKbs = ref(true)
const loadingMessages = ref(false)
const error = ref('')
const streamController = ref<AbortController | null>(null)
const messageList = ref<HTMLElement | null>(null)

const selectedKb = computed(() => kbs.value.find((kb) => kb.id === selectedKbId.value))

async function loadKbs() {
  loadingKbs.value = true
  try {
    const result = await api<{ kbs: Kb[] }>('/kbs')
    kbs.value = result.kbs
    if (!selectedKbId.value && kbs.value[0]) selectedKbId.value = kbs.value[0].id
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '加载知识库失败'
  } finally {
    loadingKbs.value = false
  }
}

async function loadSessions() {
  if (!selectedKbId.value) {
    sessions.value = []
    return
  }
  try {
    const result = await api<{ sessions: ChatSession[] }>(
      `/kbs/${selectedKbId.value}/sessions`
    )
    sessions.value = result.sessions
    if (result.sessions[0]) {
      await selectSession(result.sessions[0].id)
    } else {
      sessionId.value = ''
      messages.value = []
    }
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '加载会话失败'
  }
}

async function selectSession(id: string) {
  sessionId.value = id
  loadingMessages.value = true
  try {
    const result = await api<{ messages: Message[] }>(
      `/kbs/${selectedKbId.value}/sessions/${id}`
    )
    messages.value = result.messages
    await scrollToBottom()
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '加载消息失败'
  } finally {
    loadingMessages.value = false
  }
}

function newChat() {
  sessionId.value = ''
  messages.value = []
  error.value = ''
}

async function ensureSession(firstMessage: string): Promise<string> {
  if (sessionId.value) return sessionId.value
  const result = await api<{ session: ChatSession }>(`/kbs/${selectedKbId.value}/sessions`, {
    method: 'POST',
    body: JSON.stringify({ title: firstMessage.slice(0, 40) })
  })
  sessionId.value = result.session.id
  sessions.value.unshift(result.session)
  return result.session.id
}

async function scrollToBottom() {
  await nextTick()
  if (messageList.value) messageList.value.scrollTop = messageList.value.scrollHeight
}

async function send() {
  const text = input.value.trim()
  if (!text || sending.value || !selectedKbId.value) return
  error.value = ''
  sending.value = true
  input.value = ''

  const assistantId = crypto.randomUUID()
  messages.value.push({
    id: crypto.randomUUID(),
    role: 'user',
    content: text,
    sources: []
  })
  messages.value.push({
    id: assistantId,
    role: 'assistant',
    content: '',
    sources: [],
    pending: true
  })
  await scrollToBottom()

  try {
    const id = await ensureSession(text)
    const controller = new AbortController()
    streamController.value = controller
    const response = await fetch(`/api/kbs/${selectedKbId.value}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ message: text, sessionId: id }),
      signal: controller.signal
    })
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { statusMessage?: string }
      throw new Error(body.statusMessage || `请求失败 (${response.status})`)
    }
    if (!response.body) throw new Error('浏览器不支持流式响应')

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const blocks = buffer.split('\n\n')
      buffer = blocks.pop() ?? ''
      for (const block of blocks) {
        const line = block.split('\n').find((item) => item.startsWith('data: '))
        if (!line) continue
        const event = JSON.parse(line.slice(6)) as {
          type: string
          text?: string
          sources?: Source[]
          message?: string
          sessionId?: string
          messageId?: string
        }
        if (event.type === 'meta' && event.sessionId) sessionId.value = event.sessionId
        if (event.type === 'sources') {
          const target = messages.value.find((message) => message.id === assistantId)
          if (target) target.sources = event.sources ?? []
        }
        if (event.type === 'token') {
          const target = messages.value.find((message) => message.id === assistantId)
          if (target) target.content += event.text ?? ''
          await scrollToBottom()
        }
        if (event.type === 'done') {
          const target = messages.value.find((message) => message.id === assistantId)
          if (target) {
            target.pending = false
            if (event.messageId) target.id = event.messageId
          }
        }
        if (event.type === 'error') throw new Error(event.message || '回答失败')
      }
    }
    await loadSessions()
  } catch (err) {
    const target = messages.value.find((message) => message.id === assistantId)
    if (target) {
      target.pending = false
      if (!target.content) target.content = err instanceof Error ? err.message : '回答失败'
    }
    error.value = err instanceof Error ? err.message : '回答失败'
  } finally {
    streamController.value = null
    sending.value = false
    await scrollToBottom()
  }
}

function stop() {
  streamController.value?.abort()
  sending.value = false
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    void send()
  }
}

async function logout() {
  await auth.logout()
  window.location.href = '/login'
}

watch(selectedKbId, () => {
  sessionId.value = ''
  messages.value = []
  void loadSessions()
})

onMounted(loadKbs)
</script>

<template>
  <div class="app-shell">
    <aside class="sidebar">
      <div class="sidebar-head">
        <div class="brand compact">
          <span class="brand-mark">K</span>
          <span>KBQA</span>
        </div>
      </div>

      <label class="field kb-select">
        <span>知识库</span>
        <select v-model="selectedKbId">
          <option v-for="kb in kbs" :key="kb.id" :value="kb.id">{{ kb.name }}</option>
        </select>
      </label>

      <button class="button primary full new-chat" :disabled="!selectedKbId" @click="newChat">
        + 新对话
      </button>

      <div class="session-head">
        <span>会话</span>
        <span class="muted small">{{ sessions.length }}</span>
      </div>
      <div class="session-list">
        <button
          v-for="session in sessions"
          :key="session.id"
          class="session-item"
          :class="{ active: session.id === sessionId }"
          @click="selectSession(session.id)"
        >
          {{ session.title }}
        </button>
        <p v-if="!sessions.length" class="muted small pad">还没有会话</p>
      </div>

      <div class="sidebar-foot">
        <RouterLink v-if="auth.isAdmin" to="/admin" class="foot-link">管理后台</RouterLink>
        <button class="foot-link" @click="logout">退出</button>
        <div class="user-chip">
          <span class="avatar">{{ auth.user?.username?.slice(0, 1).toUpperCase() }}</span>
          <span>{{ auth.user?.username }}</span>
        </div>
      </div>
    </aside>

    <main class="main-panel">
      <header class="topbar">
        <div>
          <p class="eyebrow">知识库问答</p>
          <h2>{{ selectedKb?.name || '选择知识库' }}</h2>
        </div>
        <span class="badge">{{ sending ? '生成中' : '就绪' }}</span>
      </header>

      <section ref="messageList" class="chat-area">
        <p v-if="error" class="notice error">{{ error }}</p>
        <p v-if="loadingKbs" class="muted">加载中…</p>

        <div v-if="!selectedKb" class="empty-state">
          <div class="empty-mark">K</div>
          <h1>先创建一个知识库</h1>
          <p class="muted">在管理后台创建知识库，然后回到这里提问。</p>
        </div>

        <div v-else-if="!messages.length && !loadingMessages" class="empty-state">
          <div class="empty-mark">⌘</div>
          <h1>{{ selectedKb.name }}</h1>
          <p class="muted">问一个基于知识库的问题，回答会带来源引用。</p>
        </div>

        <div v-for="message in messages" :key="message.id" class="message" :class="message.role">
          <div v-if="message.role === 'assistant'" class="message-avatar assistant">AI</div>
          <div v-else class="message-avatar">{{ auth.user?.username?.slice(0, 1).toUpperCase() }}</div>
          <div class="message-body">
            <div class="message-content">
              {{ message.content }}<span v-if="message.pending" class="caret" />
            </div>
            <div v-if="message.sources.length" class="sources">
              <a
                v-for="(source, index) in message.sources"
                :key="source.chunkId"
                class="source-card"
                :href="source.url || '#'"
                target="_blank"
                rel="noreferrer"
              >
                <span class="source-index">[{{ index + 1 }}]</span>
                <span class="source-title">{{ source.title }}</span>
                <span v-if="source.path" class="source-path">{{ source.path }}</span>
                <span v-if="source.pageFrom" class="source-page">第 {{ source.pageFrom }} 页</span>
              </a>
            </div>
          </div>
        </div>

        <p v-if="loadingMessages" class="muted">加载消息…</p>
      </section>

      <footer class="composer">
        <textarea
          v-model="input"
          rows="1"
          :disabled="!selectedKb"
          placeholder="问一个基于知识库的问题… Enter 发送，Shift+Enter 换行"
          @keydown="onKeydown"
        />
        <button v-if="sending" class="button ghost" @click="stop">停止</button>
        <button v-else class="button primary" :disabled="!input.trim() || !selectedKb" @click="send">
          发送
        </button>
      </footer>
    </main>
  </div>
</template>
