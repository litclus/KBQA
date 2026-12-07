<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { api } from '../lib/api'

interface Alert {
  id: string
  severity: 'critical' | 'warning' | 'info'
  title: string
  detail: string
  value: number
  threshold: number
}

interface AlertResult {
  alerts: Alert[]
  status: 'ok' | 'warning' | 'critical'
  thresholds: Record<string, number>
  checkedAt: string
}

const result = ref<AlertResult | null>(null)
const loading = ref(false)
const error = ref('')

async function load() {
  loading.value = true
  error.value = ''
  try {
    result.value = await api<AlertResult>('/admin/alerts')
  } catch {
    error.value = '加载告警失败'
    result.value = null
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
        <h3>告警</h3>
        <p class="muted small">队列积压、死信、长时间无进展、失败任务和服务健康。</p>
      </div>
      <div class="row-actions">
        <span
          v-if="result"
          class="badge"
          :class="{ ok: result.status === 'ok' }"
        >
          {{ result.status }}
        </span>
        <button class="button ghost" :disabled="loading" @click="load">刷新</button>
      </div>
    </div>

    <p v-if="error" class="notice error">{{ error }}</p>
    <p v-if="result && !result.alerts.length && !error" class="notice">
      当前没有告警。
    </p>

    <div v-if="result?.alerts.length" class="eval-runs">
      <div v-for="alert in result.alerts" :key="alert.id" class="eval-run">
        <div class="eval-run-head">
          <strong>
            <span class="badge" :class="{ ok: alert.severity === 'info' }">
              {{ alert.severity }}
            </span>
            {{ alert.title }}
          </strong>
          <span class="muted small">{{ alert.value }} / 阈值 {{ alert.threshold }}</span>
        </div>
        <p class="muted small">{{ alert.detail }}</p>
      </div>
    </div>

    <p v-if="result" class="muted small">
      检查时间 {{ new Date(result.checkedAt).toLocaleString() }}
    </p>
  </section>
</template>
