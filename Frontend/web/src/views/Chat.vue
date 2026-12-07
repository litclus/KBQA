<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { Kb } from '@kbqa/shared'
import { useAuthStore } from '../stores/auth'
import { api, ApiError } from '../lib/api'

const auth = useAuthStore()
const kbs = ref<Kb[]>([])
const selectedId = ref('')
const creating = ref(false)
const newName = ref('')
const loading = ref(true)
const error = ref('')

const selected = computed(() => kbs.value.find((kb) => kb.id === selectedId.value))

async function loadKbs() {
  loading.value = true
  try {
    const result = await api<{ kbs: Kb[] }>('/kbs')
    kbs.value = result.kbs
    if (!selectedId.value && kbs.value[0]) selectedId.value = kbs.value[0].id
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '加载知识库失败'
  } finally {
    loading.value = false
  }
}

async function createKb() {
  const name = newName.value.trim()
  if (!name) return
  creating.value = true
  error.value = ''
  try {
    const result = await api<{ kb: Kb }>('/kbs', {
      method: 'POST',
      body: JSON.stringify({ name })
    })
    kbs.value.unshift(result.kb)
    selectedId.value = result.kb.id
    newName.value = ''
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '创建知识库失败'
  } finally {
    creating.value = false
  }
}

async function logout() {
  await auth.logout()
  window.location.href = '/login'
}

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

      <div class="kb-create">
        <input v-model="newName" placeholder="新知识库名称" @keydown.enter="createKb" />
        <button class="icon-button" :disabled="creating" title="创建知识库" @click="createKb">
          +
        </button>
      </div>

      <div class="kb-list">
        <p v-if="loading" class="muted small pad">加载中…</p>
        <p v-else-if="!kbs.length" class="muted small pad">还没有知识库，先创建一个。</p>
        <button
          v-for="kb in kbs"
          :key="kb.id"
          class="kb-item"
          :class="{ active: kb.id === selectedId }"
          @click="selectedId = kb.id"
        >
          <span class="kb-dot" />
          <span class="kb-name">{{ kb.name }}</span>
          <span class="kb-role">{{ kb.role }}</span>
        </button>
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
          <p class="eyebrow">当前知识库</p>
          <h2>{{ selected?.name || '选择或创建知识库' }}</h2>
        </div>
        <span class="badge">{{ selected ? selected.status : 'idle' }}</span>
      </header>

      <section class="chat-area">
        <div v-if="error" class="notice error">{{ error }}</div>

        <div v-if="!selected" class="empty-state">
          <div class="empty-mark">K</div>
          <h1>先创建一个知识库</h1>
          <p class="muted">Phase 1 已完成认证、知识库与 schema/角色生命周期，对话与爬取将在后续阶段接入。</p>
        </div>

        <div v-else class="empty-state">
          <div class="empty-mark">⌘</div>
          <h1>{{ selected.name }}</h1>
          <p class="muted">
            Schema：<code>{{ selected.schemaName }}</code> · 角色：<code>{{ selected.roleName }}</code>
          </p>
          <div class="phase-note">
            <strong>Phase 1 脚手架</strong>
            <span>对话、混合召回、爬取控制台和内容分析将在下一阶段接入这个界面。</span>
          </div>
        </div>
      </section>

      <footer class="composer">
        <textarea disabled placeholder="对话功能将在 Phase 2 接入…" rows="1" />
        <button class="button primary" disabled>发送</button>
      </footer>
    </main>
  </div>
</template>
