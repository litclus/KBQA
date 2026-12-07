<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import type { Kb } from '@kbqa/shared'
import { api, ApiError } from '../lib/api'
import { notify } from '../lib/toast'

const props = defineProps<{ kbs: Kb[] }>()
const selectedKbId = ref(props.kbs[0]?.id ?? '')
const rerank = ref(true)
const cache = ref(true)
const analysis = ref(true)
const topK = ref(6)
const model = ref('')
const temperature = ref(0.2)
const maxTokens = ref(1600)
const systemPrompt = ref('')
const answerLanguage = ref<'auto' | 'zh' | 'en'>('auto')
const message = ref('')
const error = ref('')
const busy = ref(false)

function loadFrom(kb?: Kb) {
  rerank.value = kb?.settings?.rerankEnabled ?? true
  cache.value = kb?.settings?.cacheEnabled ?? true
  analysis.value = kb?.settings?.analysisEnabled ?? true
  topK.value = kb?.settings?.topK ?? 6
  model.value = kb?.settings?.model ?? ''
  temperature.value = kb?.settings?.temperature ?? 0.2
  maxTokens.value = kb?.settings?.maxTokens ?? 1600
  systemPrompt.value = kb?.settings?.systemPrompt ?? ''
  answerLanguage.value = kb?.settings?.answerLanguage ?? 'auto'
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
        topK: topK.value,
        model: model.value.trim(),
        temperature: temperature.value,
        maxTokens: maxTokens.value,
        systemPrompt: systemPrompt.value.trim(),
        answerLanguage: answerLanguage.value
      })
    })
    message.value = '已保存；新配置会在下一次检索/对话/入库时生效。'
    notify('知识库配置已保存', 'success')
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '保存失败'
    notify(error.value, 'error')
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

    <div class="crawl-kb">
      <label class="field grow">
        <span>生成模型</span>
        <input v-model="model" placeholder="留空使用 COMPLETIONS_MODEL" />
      </label>
      <label class="field crawl-number">
        <span>Temperature</span>
        <input v-model.number="temperature" type="number" min="0" max="1" step="0.1" />
      </label>
      <label class="field crawl-number">
        <span>Max tokens</span>
        <input v-model.number="maxTokens" type="number" min="256" max="8192" step="128" />
      </label>
      <label class="field">
        <span>回答语言</span>
        <select v-model="answerLanguage">
          <option value="auto">自动</option>
          <option value="zh">中文</option>
          <option value="en">English</option>
        </select>
      </label>
    </div>
    <label class="field">
      <span>附加系统提示词</span>
      <textarea
        v-model="systemPrompt"
        rows="3"
        placeholder="例如：回答保持简洁，面向运维人员，先给结论再给步骤。"
      />
    </label>
  </section>
</template>
