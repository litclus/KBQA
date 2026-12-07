<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { Kb } from '@kbqa/shared'
import { api, ApiError } from '../lib/api'
import { notify } from '../lib/toast'

interface KeyRecord {
  id: string
  name: string
  kbId?: string | null
  kbName?: string | null
  scopes: string[]
  lastUsedAt: string | null
  expiresAt: string | null
  createdAt: string
}

const props = defineProps<{ kbs: Kb[] }>()
const keys = ref<KeyRecord[]>([])
const name = ref('')
const kbId = ref('')
const expiresInDays = ref<number | ''>('')
const scopes = ref<string[]>(['kb:read'])
const createdKey = ref('')
const error = ref('')
const busy = ref(false)

async function load() {
  try {
    const result = await api<{ keys: KeyRecord[] }>('/api-keys')
    keys.value = result.keys
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '加载 API Key 失败'
  }
}

async function create() {
  if (!name.value.trim()) return
  if (!scopes.value.length) {
    error.value = '至少选择一个 scope'
    return
  }
  busy.value = true
  error.value = ''
  createdKey.value = ''
  try {
    const result = await api<{ key: string }>('/api-keys', {
      method: 'POST',
      body: JSON.stringify({
        name: name.value.trim(),
        kbId: kbId.value || undefined,
        scopes: scopes.value,
        expiresInDays: expiresInDays.value === '' ? undefined : Number(expiresInDays.value)
      })
    })
    createdKey.value = result.key
    name.value = ''
    notify('API Key 已创建', 'success')
    await load()
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '创建失败'
    notify(error.value, 'error')
  } finally {
    busy.value = false
  }
}

async function revoke(key: KeyRecord) {
  if (!window.confirm(`撤销 API Key「${key.name}」？`)) return
  try {
    await api(`/api-keys/${key.id}`, { method: 'DELETE' })
    notify('API Key 已撤销', 'success')
    await load()
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '撤销失败'
    notify(error.value, 'error')
  }
}

onMounted(load)
</script>

<template>
  <section class="card">
    <div class="card-head">
      <div>
        <h3>API Key</h3>
        <p class="muted small">用于自动化/外部客户端，Bearer 认证；只显示一次。</p>
      </div>
    </div>

    <p v-if="error" class="notice error">{{ error }}</p>
    <p v-if="createdKey" class="notice success-note">
      新 Key（只显示一次）：<code>{{ createdKey }}</code>
    </p>

    <div class="crawl-kb">
      <label class="field grow">
        <span>名称</span>
        <input v-model="name" placeholder="例如：CI 更新脚本" />
      </label>
      <label class="field grow">
        <span>绑定知识库（可选）</span>
        <select v-model="kbId">
          <option value="">不绑定</option>
          <option v-for="kb in kbs" :key="kb.id" :value="kb.id">{{ kb.name }}</option>
        </select>
      </label>
      <label class="field crawl-number">
        <span>有效天数</span>
        <input v-model.number="expiresInDays" type="number" min="1" max="365" placeholder="永久" />
      </label>
      <label class="checkline"><input v-model="scopes" type="checkbox" value="kb:read" /> read</label>
      <label class="checkline"><input v-model="scopes" type="checkbox" value="kb:write" /> write</label>
      <label class="checkline"><input v-model="scopes" type="checkbox" value="kb:admin" /> admin</label>
      <button class="button primary" :disabled="busy" @click="create">创建</button>
    </div>

    <div class="table">
      <div class="table-row table-head key-row">
        <span>名称 / scopes</span>
        <span>范围</span>
        <span>最近使用 / 过期</span>
        <span />
      </div>
      <div v-for="key in keys" :key="key.id" class="table-row key-row">
        <span>
          {{ key.name }}
          <small class="muted block mono">{{ key.scopes.join(', ') }}</small>
        </span>
        <span class="muted small">{{ key.kbName || '全局' }}</span>
        <span class="muted small">
          {{ key.lastUsedAt ? new Date(key.lastUsedAt).toLocaleString() : '未使用' }}
          · {{ key.expiresAt ? new Date(key.expiresAt).toLocaleDateString() : '永久' }}
        </span>
        <span class="row-actions">
          <button class="button ghost danger" @click="revoke(key)">撤销</button>
        </span>
      </div>
      <p v-if="!keys.length" class="muted pad">还没有 API Key</p>
    </div>
  </section>
</template>
