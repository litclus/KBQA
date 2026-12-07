<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import type { Kb } from '@kbqa/shared'
import { api, ApiError } from '../lib/api'

const props = defineProps<{ kbs: Kb[] }>()
const selectedKbId = ref(props.kbs[0]?.id ?? '')
const rerank = ref(true)
const cache = ref(true)
const analysis = ref(true)
const topK = ref(6)
const message = ref('')
const error = ref('')
const busy = ref(false)

function loadFrom(kb?: Kb) {
  rerank.value = kb?.settings?.rerankEnabled ?? true
  cache.value = kb?.settings?.cacheEnabled ?? true
  analysis.value = kb?.settings?.analysisEnabled ?? true
  topK.value = kb?.settings?.topK ?? 6
}

watch(selectedKbId, () => loadFrom(props.kbs.find((kb) => kb.id === selectedKbId.value)))
watch(
  () => props.kbs,
  (list) => {
    if (!selectedKbId.value && list[0]) selectedKbId.value = list[0].id
    loadFrom(list.find((kb) => kb.id === selectedKbId.value))
  },
  { deep: true }
)

async function save() {
  busy.value = true
  message.value = ''
  error.value = ''
  try {
    await api(`/kbs/${selectedKbId.value}/settings`, {
      method: 'PATCH',
      body: JSON.stringify({
        rerankEnabled: rerank.value,
        cacheEnabled: cache.value,
        analysisEnabled: analysis.value,
        topK: topK.value
      })
    })
    message.value = '已保存；新配置会在下一次检索/入库时生效。'
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '保存失败'
  } finally {
    busy.value = false
  }
}

onMounted(() => loadFrom(props.kbs.find((kb) => kb.id === selectedKbId.value)))
</script>

<template>
  <section class="card">
    <div class="card-head">
      <div>
        <h3>知识库配置</h3>
        <p class="muted small">按 KB 覆盖重排、缓存、内容分析和 topK。</p>
      </div>
    </div>

    <p v-if="message" class="notice">{{ message }}</p>
    <p v-if="error" class="notice error">{{ error }}</p>

    <div class="crawl-kb">
      <label class="field grow">
        <span>知识库</span>
        <select v-model="selectedKbId">
          <option v-for="kb in kbs" :key="kb.id" :value="kb.id">{{ kb.name }}</option>
        </select>
      </label>
      <label class="checkline"><input v-model="rerank" type="checkbox" /> 重排</label>
      <label class="checkline"><input v-model="cache" type="checkbox" /> 缓存</label>
      <label class="checkline"><input v-model="analysis" type="checkbox" /> 内容分析</label>
      <label class="field crawl-number">
        <span>TopK</span>
        <input v-model.number="topK" type="number" min="1" max="30" />
      </label>
      <button class="button primary" :disabled="busy || !selectedKbId" @click="save">保存</button>
    </div>
  </section>
</template>
