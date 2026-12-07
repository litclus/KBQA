<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import type { Kb } from '@kbqa/shared'
import { api, ApiError } from '../lib/api'

interface DocumentRow {
  id: string
  title: string
  sourceType: string
  url?: string
  filePath?: string
  status: string
  version: number
  sections: number
  chunks: number
  updatedAt: string
}

const props = defineProps<{ kbs: Kb[] }>()
const selectedKbId = ref(props.kbs[0]?.id ?? '')
const documents = ref<DocumentRow[]>([])
const loading = ref(false)
const error = ref('')

async function load() {
  if (!selectedKbId.value) return
  loading.value = true
  error.value = ''
  try {
    const result = await api<{ documents: DocumentRow[] }>(
      `/kbs/${selectedKbId.value}/documents`
    )
    documents.value = result.documents
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '加载文档失败'
  } finally {
    loading.value = false
  }
}

watch(selectedKbId, load)
onMounted(load)
</script>

<template>
  <section class="card">
    <div class="card-head">
      <div>
        <h3>文档</h3>
        <p class="muted small">已入库的页面与文档，按章节切块后的结果。</p>
      </div>
      <label class="field doc-kb-select">
        <span>知识库</span>
        <select v-model="selectedKbId">
          <option v-for="kb in kbs" :key="kb.id" :value="kb.id">{{ kb.name }}</option>
        </select>
      </label>
    </div>

    <p v-if="error" class="notice error">{{ error }}</p>
    <p v-if="loading" class="muted">加载中…</p>
    <div v-else class="table">
      <div class="table-row table-head doc-table-row">
        <span>标题</span>
        <span>类型 / 状态</span>
        <span>章节</span>
        <span>Chunks</span>
      </div>
      <div v-for="doc in documents" :key="doc.id" class="table-row doc-table-row">
        <span>
          <strong>{{ doc.title }}</strong>
          <small class="muted block mono">{{ doc.url || doc.filePath }}</small>
        </span>
        <span><span class="badge">{{ doc.sourceType }}</span> {{ doc.status }}</span>
        <span>{{ doc.sections }}</span>
        <span>{{ doc.chunks }}</span>
      </div>
      <p v-if="!documents.length" class="muted pad">还没有已入库文档，先跑一次爬取和 ingest。</p>
    </div>
  </section>
</template>
