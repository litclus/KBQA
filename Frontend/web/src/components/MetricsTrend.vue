<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { api } from '../lib/api'

interface Sample {
  time: string
  crawlPending?: number
  ingestPending?: number
  jobs?: Record<string, number>
  evals?: Record<string, number>
}

const samples = ref<Sample[]>([])
const hours = ref(24)
const loading = ref(false)
const error = ref('')

async function load() {
  loading.value = true
  error.value = ''
  try {
    const result = await api<{ samples: Sample[] }>(
      `/admin/metrics/history?hours=${hours.value}&limit=240`
    )
    samples.value = result.samples
  } catch {
    error.value = '加载趋势失败'
  } finally {
    loading.value = false
  }
}

const series = computed(() => [
  {
    name: 'crawl pending',
    color: 'var(--chart-1, #5b8def)',
    values: samples.value.map((sample) => Number(sample.crawlPending ?? 0))
  },
  {
    name: 'ingest pending',
    color: 'var(--chart-2, #e0a23a)',
    values: samples.value.map((sample) => Number(sample.ingestPending ?? 0))
  },
  {
    name: 'running jobs',
    color: 'var(--chart-3, #3ba55d)',
    values: samples.value.map((sample) => Number(sample.jobs?.running ?? 0))
  }
])

const maxValue = computed(() => {
  const max = Math.max(1, ...series.value.flatMap((item) => item.values))
  return Math.ceil(max * 1.15)
})

function points(values: number[]): string {
  if (values.length < 2) return ''
  const width = 600
  const height = 150
  const pad = 8
  return values
    .map((value, index) => {
      const x = pad + (index / (values.length - 1)) * (width - pad * 2)
      const y = height - pad - (value / maxValue.value) * (height - pad * 2)
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
}

const firstTime = computed(() =>
  samples.value.length ? new Date(samples.value[0]!.time).toLocaleTimeString() : ''
)
const lastTime = computed(() =>
  samples.value.length
    ? new Date(samples.value[samples.value.length - 1]!.time).toLocaleTimeString()
    : ''
)

watch(hours, load)
onMounted(load)
</script>

<template>
  <section class="card">
    <div class="card-head">
      <div>
        <h3>指标趋势</h3>
        <p class="muted small">最近 {{ hours }} 小时的队列积压与运行中任务，来自 metric_samples 采样。</p>
      </div>
      <div class="row-actions">
        <label class="field">
          <span>时间范围</span>
          <select v-model.number="hours">
            <option :value="1">1 小时</option>
            <option :value="6">6 小时</option>
            <option :value="24">24 小时</option>
            <option :value="72">3 天</option>
            <option :value="168">7 天</option>
          </select>
        </label>
        <button class="button ghost" :disabled="loading" @click="load">刷新</button>
      </div>
    </div>

    <p v-if="error" class="notice error">{{ error }}</p>
    <p v-else-if="samples.length < 2" class="muted small">
      样本不足（{{ samples.length }} 条），采样器每分钟写入一次。
    </p>

    <template v-else>
      <svg class="metrics-chart" viewBox="0 0 600 160" preserveAspectRatio="none">
        <line x1="8" y1="142" x2="592" y2="142" class="chart-axis" />
        <polyline
          v-for="item in series"
          :key="item.name"
          :points="points(item.values)"
          fill="none"
          :stroke="item.color"
          stroke-width="2"
          vector-effect="non-scaling-stroke"
        />
      </svg>
      <div class="eval-details">
        <span v-for="item in series" :key="item.name" class="badge">
          {{ item.name }}：{{ item.values[item.values.length - 1] ?? 0 }}
        </span>
        <span class="muted small">
          {{ firstTime }} → {{ lastTime }}
        </span>
      </div>
    </template>
  </section>
</template>
