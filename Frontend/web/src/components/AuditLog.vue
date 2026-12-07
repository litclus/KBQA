<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { api } from '../lib/api'

interface Log {
  id: string
  action: string
  detail: Record<string, unknown>
  ip?: string
  username?: string
  kbName?: string
  createdAt: string
}

const logs = ref<Log[]>([])
const loading = ref(false)

async function load() {
  loading.value = true
  try {
    const result = await api<{ logs: Log[] }>('/admin/audit?limit=80')
    logs.value = result.logs
  } catch {
    logs.value = []
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="card">
    <div class="card-head">
      <div>
        <h3>审计日志</h3>
        <p class="muted small">登录、KB、成员、Key、评测、爬取等操作。</p>
      </div>
      <button class="button ghost" :disabled="loading" @click="load">刷新</button>
    </div>

    <p v-if="loading" class="muted">加载中…</p>
    <div v-else class="table">
      <div class="table-row table-head audit-row">
        <span>时间</span>
        <span>用户</span>
        <span>动作</span>
        <span>详情</span>
      </div>
      <div v-for="log in logs" :key="log.id" class="table-row audit-row">
        <span class="mono small">{{ new Date(log.createdAt).toLocaleString() }}</span>
        <span class="small">{{ log.username || '—' }}</span>
        <span class="small">{{ log.action }}</span>
        <span class="muted small audit-detail">{{ JSON.stringify(log.detail) }}</span>
      </div>
      <p v-if="!logs.length" class="muted pad">暂无日志</p>
    </div>
  </section>
</template>
