<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { Kb } from '@kbqa/shared'
import { api, ApiError } from '../lib/api'

interface Hit {
  chunkId: string
  documentId: string
  title: string
  url?: string
  path?: string
  pageFrom?: number
  pageTo?: number
  content: string
  score: number
  kbId?: string
  kbName?: string
}

const props = defineProps<{ kbs: Kb[] }>()
const selectedKbId = ref(props.kbs[0]?.id ?? '')
const crossKb = ref(false)
const query = ref('')
const loading = ref(false)
const error = ref('')
const elapsedMs = ref(0)
const candidates = ref(0)
const hits = ref<Hit[]>([])
const submitted = ref(false)
const selectedKb = computed(() => props.kbs.find((kb) => kb.id === selectedKbId.value))

async function run() {
  if (!query.value.trim()) return
  if (!crossKb.value && !selectedKbId.value) return
  loading.value = true
  error.value = ''
  submitted.value = true
  try {
    const result = crossKb.value
      ? await api<{ elapsedMs: number; candidates: number; hits: Hit[] }>('/search', {
          method: 'POST',
          body: JSON.stringify({ query: query.value.trim(), limit: 10 })
        })
      : await api<{ elapsedMs: number; candidates: number; hits: Hit[] }>(
          `/kbs/${selectedKbId.value}/search`,
          {
            method: 'POST',
            body: JSON.stringify({ query: query.value.trim() })
          }
        )
    elapsedMs.value = result.elapsedMs
    candidates.value = result.candidates
    hits.value = result.hits
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '检索失败'
    hits.value = []
  } finally {
    loading.value = false
  }
}

watch([selectedKbId, crossKb], () => {
  hits.value = []
  submitted.value = false
  elapsedMs.value = 0
})

onMounted(() => {
  if (!selectedKbId.value && props.kbs[0]) selectedKbId.value = props.kbs[0].id
})
</script>

<template>
  <section class="card">
    <div class="card-head">
      <div>
        <h3>召回调试</h3>
        <p class="muted small">直接看 query 的向量 + BM25 + RRF + 重排结果，不调用生成模型。</p>
      </div>
      <span v-if="submitted" class="badge">{{ elapsedMs }}ms · {{ candidates }} 候选</span>
    </div>

    <p v-if="error" class="notice error">{{ error }}</p>

    <div class="crawl-kb">
      <label class="field grow">
        <span>知识库</span>
        <select v-model="selectedKbId" :disabled="crossKb">
          <option v-for="kb in kbs" :key="kb.id" :value="kb.id">{{ kb.name }}</option>
        </select>
      </label>
      <label class="checkline">
        <input v-model="crossKb" type="checkbox" />
        跨全部知识库
      </label>
      <label class="field grow">
        <span>查询</span>
        <input v-model="query" placeholder="例如：安装步骤是什么？" @keydown.enter="run" />
      </label>
      <button class="button primary" :disabled="loading || (!crossKb && !selectedKb)" @click="run">
        {{ loading ? '检索中…' : '检索' }}
      </button>
    </div>

    <div v-if="hits.length" class="debug-hits">
      <div
        v-for="(hit, index) in hits"
        :key="`${hit.kbId || selectedKbId}:${hit.chunkId}`"
        class="debug-hit"
      >
        <div class="debug-hit-head">
          <span class="source-index">[{{ index + 1 }}]</span>
          <strong>{{ hit.title }}</strong>
          <span v-if="hit.kbName" class="badge">{{ hit.kbName }}</span>
          <span class="badge">{{ hit.score.toFixed(4) }}</span>
        </div>
        <p class="muted small">
          {{ hit.path }}
          <span v-if="hit.pageFrom"> · 第 {{ hit.pageFrom }} 页</span>
        </p>
        <p class="debug-content">{{ hit.content.slice(0, 420) }}</p>
      </div>
    </div>

    <p v-else-if="submitted && !loading" class="muted pad">没有召回结果。</p>
  </section>
</template>
