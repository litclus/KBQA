<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { api } from '../lib/api'

interface Status {
  health: { models: boolean; parser: boolean }
  queues: { crawl: number; ingest: number; crawlDlq: number; ingestDlq: number }
  counts: {
    users: number
    kbs: number
    jobs: number
    runningJobs: number
    storageStates: number
  }
  flags: { cache: boolean; rerank: boolean; analysis: boolean }
  metrics: {
    uptimeSeconds: number
    requests: number
    durationMs: number
    byStatus: Record<string, number>
  }
  time: string
}

const status = ref<Status | null>(null)
const loading = ref(false)

async function load() {
  loading.value = true
  try {
    status.value = await api<Status>('/admin/system')
  } catch {
    status.value = null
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
        <h3>系统状态</h3>
        <p class="muted small">模型/解析器健康、队列积压和降级开关。</p>
      </div>
      <button class="button ghost" :disabled="loading" @click="load">刷新</button>
    </div>

    <p v-if="!status" class="muted">暂无状态</p>
    <template v-else>
      <div class="status-grid">
        <div class="status-item">
          <span class="muted small">Models</span>
          <span class="status-dot" :class="{ ok: status.health.models }" />
        </div>
        <div class="status-item">
          <span class="muted small">Parser</span>
          <span class="status-dot" :class="{ ok: status.health.parser }" />
        </div>
        <div class="status-item">
          <span class="muted small">Cache</span>
          <span class="badge">{{ status.flags.cache ? 'on' : 'off' }}</span>
        </div>
        <div class="status-item">
          <span class="muted small">Rerank</span>
          <span class="badge">{{ status.flags.rerank ? 'on' : 'off' }}</span>
        </div>
        <div class="status-item">
          <span class="muted small">Analysis</span>
          <span class="badge">{{ status.flags.analysis ? 'on' : 'off' }}</span>
        </div>
      </div>

      <div class="table status-table">
        <div class="table-row table-head">
          <span>队列</span>
          <span>待处理</span>
          <span>DLQ</span>
        </div>
        <div class="table-row">
          <span>crawl</span>
          <span>{{ status.queues.crawl }}</span>
          <span>{{ status.queues.crawlDlq }}</span>
        </div>
        <div class="table-row">
          <span>ingest</span>
          <span>{{ status.queues.ingest }}</span>
          <span>{{ status.queues.ingestDlq }}</span>
        </div>
        <div class="table-row">
          <span>用户 / KB / 任务</span>
          <span colspan="2">{{ status.counts.users }} / {{ status.counts.kbs }} / {{ status.counts.jobs }}（运行 {{ status.counts.runningJobs }}）</span>
        </div>
      </div>
      <p class="muted small">
        存储的登录状态：{{ status.counts.storageStates }} 个 · 运行
        {{ Math.floor(status.metrics.uptimeSeconds / 60) }} 分钟 · 请求
        {{ status.metrics.requests }} 次 · 平均
        {{ status.metrics.requests ? Math.round(status.metrics.durationMs / status.metrics.requests) : 0 }}ms
        · {{ new Date(status.time).toLocaleString() }}
      </p>
      <p class="muted small">
        Prometheus：<span class="mono">GET /api/metrics</span>（配置 METRICS_TOKEN 后使用 Bearer）
      </p>
    </template>
  </section>
</template>
