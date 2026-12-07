<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import type { Kb } from '@kbqa/shared'
import { api, ApiError } from '../lib/api'

interface EvalCase {
  id: string
  question: string
  expectedUrl?: string
  expectedTitle?: string
  createdAt: string
}

interface EvalRun {
  id: string
  k: number
  total: number
  progress: number
  hitAtK: number
  hitRate: number
  status: string
  error?: string | null
  settings?: { topK?: number; candidateLimit?: number; rerankEnabled?: boolean }
  detail: Array<{
    caseId: string
    question: string
    hit: boolean
    expectedUrl?: string
    expectedTitle?: string
  }>
  createdAt: string
}

const props = defineProps<{ kbs: Kb[] }>()
const selectedKbId = ref(props.kbs[0]?.id ?? '')
const cases = ref<EvalCase[]>([])
const runs = ref<EvalRun[]>([])
const question = ref('')
const expectedUrl = ref('')
const expectedTitle = ref('')
const k = ref(5)
const overrideRerank = ref<'inherit' | 'on' | 'off'>('inherit')
const overrideTopK = ref<number | null>(null)
const overrideCandidateLimit = ref<number | null>(null)
const compareBase = ref('')
const compareTarget = ref('')
const comparison = ref<EvalComparison | null>(null)
const recommendation = ref<Recommendation | null>(null)
const applying = ref(false)
const comparing = ref(false)
const sweeping = ref(false)
const sweepNotice = ref('')
const error = ref('')
const busy = ref(false)

interface EvalComparison {
  base: { id: string; k: number; hits: number; total: number; hitRate: number; createdAt: string }
  target: { id: string; k: number; hits: number; total: number; hitRate: number; createdAt: string }
  delta: number
  improved: number
  regressed: number
  unchanged: number
  rows: Array<{
    caseId: string
    question: string
    baseHit: boolean
    targetHit: boolean
    change: 'improved' | 'regressed' | 'same'
  }>
}

interface Recommendation {
  runId: string
  k: number
  total: number
  hitAtK: number
  hitRate: number
  settings: Record<string, unknown>
  createdAt: string
}

async function load() {
  if (!selectedKbId.value) return
  try {
    const [caseResult, runResult] = await Promise.all([
      api<{ cases: EvalCase[] }>(`/kbs/${selectedKbId.value}/eval-cases`),
      api<{ runs: EvalRun[] }>(`/kbs/${selectedKbId.value}/eval-runs`)
    ])
    cases.value = caseResult.cases
    runs.value = runResult.runs
    const done = runResult.runs.filter((item) => item.status === 'done')
    if (!compareTarget.value && done[0]) compareTarget.value = done[0].id
    if (!compareBase.value && done[1]) compareBase.value = done[1].id
    void loadRecommendation()
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '加载评测失败'
  }
}

async function loadRecommendation() {
  if (!selectedKbId.value) return
  try {
    const result = await api<{ recommendation: Recommendation | null }>(
      `/kbs/${selectedKbId.value}/eval-runs/recommendation`
    )
    recommendation.value = result.recommendation
  } catch {
    recommendation.value = null
  }
}

async function applyRecommendation() {
  if (!recommendation.value) return
  applying.value = true
  error.value = ''
  sweepNotice.value = ''
  try {
    await api(`/kbs/${selectedKbId.value}/settings`, {
      method: 'PATCH',
      body: JSON.stringify(recommendation.value.settings)
    })
    sweepNotice.value = `已应用推荐策略：${JSON.stringify(recommendation.value.settings)}`
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '应用推荐失败'
  } finally {
    applying.value = false
  }
}

async function compare() {
  if (!compareBase.value || !compareTarget.value) return
  comparing.value = true
  error.value = ''
  try {
    const result = await api<{ comparison: EvalComparison }>(
      `/kbs/${selectedKbId.value}/eval-runs/compare?base=${compareBase.value}&target=${compareTarget.value}`
    )
    comparison.value = result.comparison
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '对比失败'
  } finally {
    comparing.value = false
  }
}

async function addCase() {
  if (!question.value.trim()) return
  busy.value = true
  error.value = ''
  try {
    await api(`/kbs/${selectedKbId.value}/eval-cases`, {
      method: 'POST',
      body: JSON.stringify({
        question: question.value.trim(),
        expectedUrl: expectedUrl.value.trim() || undefined,
        expectedTitle: expectedTitle.value.trim() || undefined
      })
    })
    question.value = ''
    expectedUrl.value = ''
    expectedTitle.value = ''
    await load()
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '添加用例失败'
  } finally {
    busy.value = false
  }
}

async function pollRun(id: string) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    try {
      const result = await api<{ run: EvalRun }>(
        `/kbs/${selectedKbId.value}/eval-runs/${id}`
      )
      const index = runs.value.findIndex((item) => item.id === id)
      if (index >= 0) runs.value[index] = result.run
      if (result.run.status === 'done' || result.run.status === 'failed') return
    } catch {
      return
    }
  }
}

async function run() {
  busy.value = true
  error.value = ''
  try {
    const settings: { topK?: number; candidateLimit?: number; rerankEnabled?: boolean } = {}
    if (overrideTopK.value) settings.topK = Number(overrideTopK.value)
    if (overrideCandidateLimit.value) settings.candidateLimit = Number(overrideCandidateLimit.value)
    if (overrideRerank.value !== 'inherit') settings.rerankEnabled = overrideRerank.value === 'on'
    const result = await api<{ run: EvalRun }>(`/kbs/${selectedKbId.value}/eval-runs`, {
      method: 'POST',
      body: JSON.stringify({ k: k.value, settings })
    })
    runs.value.unshift(result.run)
    await pollRun(result.run.id)
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '评测失败'
  } finally {
    busy.value = false
  }
}

async function sweep() {
  sweeping.value = true
  error.value = ''
  sweepNotice.value = ''
  try {
    const result = await api<{ runs: EvalRun[] }>(`/kbs/${selectedKbId.value}/eval-runs/sweep`, {
      method: 'POST',
      body: JSON.stringify({ k: k.value })
    })
    runs.value.unshift(...result.runs)
    await Promise.all(result.runs.map((item) => pollRun(item.id)))
    const finished = result.runs
      .map((item) => runs.value.find((run) => run.id === item.id))
      .filter((run): run is EvalRun => Boolean(run && run.status === 'done'))
    const best = [...finished].sort((a, b) => b.hitRate - a.hitRate)[0]
    sweepNotice.value = best
      ? `最佳：Hit@${best.k} ${Math.round(best.hitRate * 100)}%，策略 ${JSON.stringify(
          best.settings ?? {}
        )}`
      : '扫描完成，但没有成功的运行。'
    void loadRecommendation()
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '策略扫描失败'
  } finally {
    sweeping.value = false
  }
}

async function removeCase(item: EvalCase) {
  try {
    await api(`/kbs/${selectedKbId.value}/eval-cases/${item.id}`, { method: 'DELETE' })
    await load()
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '删除失败'
  }
}

watch(selectedKbId, () => {
  comparison.value = null
  recommendation.value = null
  compareBase.value = ''
  compareTarget.value = ''
  void load()
})
onMounted(load)
</script>

<template>
  <section class="card">
    <div class="card-head">
      <div>
        <h3>评测集</h3>
        <p class="muted small">用固定问题检查 topK 是否命中预期页面/标题，不调用生成模型。</p>
      </div>
      <label class="field doc-kb-select">
        <span>知识库</span>
        <select v-model="selectedKbId">
          <option v-for="kb in kbs" :key="kb.id" :value="kb.id">{{ kb.name }}</option>
        </select>
      </label>
    </div>

    <p v-if="error" class="notice error">{{ error }}</p>

    <div class="crawl-kb">
      <label class="field grow">
        <span>问题</span>
        <input v-model="question" placeholder="评测问题" />
      </label>
      <label class="field grow">
        <span>预期 URL</span>
        <input v-model="expectedUrl" placeholder="https://..." />
      </label>
      <label class="field grow">
        <span>或预期标题</span>
        <input v-model="expectedTitle" placeholder="文档标题片段" />
      </label>
      <button class="button primary" :disabled="busy" @click="addCase">添加用例</button>
    </div>

    <div class="table">
      <div class="table-row table-head eval-row">
        <span>问题</span>
        <span>预期</span>
        <span />
      </div>
      <div v-for="item in cases" :key="item.id" class="table-row eval-row">
        <span>{{ item.question }}</span>
        <span class="muted small">{{ item.expectedUrl || item.expectedTitle }}</span>
        <span class="row-actions">
          <button class="button ghost danger" @click="removeCase(item)">删除</button>
        </span>
      </div>
      <p v-if="!cases.length" class="muted pad">还没有评测用例</p>
    </div>

    <div class="eval-run-bar">
      <label class="field crawl-number">
        <span>TopK</span>
        <input v-model.number="k" type="number" min="1" max="20" />
      </label>
      <label class="field">
        <span>重排覆盖</span>
        <select v-model="overrideRerank">
          <option value="inherit">继承 KB</option>
          <option value="on">开启</option>
          <option value="off">关闭</option>
        </select>
      </label>
      <label class="field crawl-number">
        <span>候选 TopK</span>
        <input v-model.number="overrideTopK" type="number" min="1" max="30" placeholder="继承" />
      </label>
      <label class="field crawl-number">
        <span>候选池</span>
        <input
          v-model.number="overrideCandidateLimit"
          type="number"
          min="10"
          max="100"
          placeholder="继承"
        />
      </label>
      <button class="button primary" :disabled="busy || !cases.length" @click="run">
        {{ busy ? '评测中…' : '运行评测' }}
      </button>
      <button class="button ghost" :disabled="sweeping || !cases.length" @click="sweep">
        {{ sweeping ? '扫描中…' : '策略扫描' }}
      </button>
    </div>

    <p v-if="sweepNotice" class="notice">{{ sweepNotice }}</p>

    <div v-if="recommendation" class="eval-run">
      <div class="eval-run-head">
        <strong>
          推荐策略 Hit@{{ recommendation.k }}
          {{ Math.round(recommendation.hitRate * 100) }}%
        </strong>
        <span class="muted small">
          {{ recommendation.hitAtK }}/{{ recommendation.total }} ·
          {{ new Date(recommendation.createdAt).toLocaleString() }}
        </span>
      </div>
      <p class="muted small">策略：{{ JSON.stringify(recommendation.settings) }}</p>
      <button class="button ghost" :disabled="applying" @click="applyRecommendation">
        {{ applying ? '应用中…' : '应用到 KB' }}
      </button>
    </div>

    <div v-if="runs.length" class="eval-runs">
      <div v-for="run in runs.slice(0, 3)" :key="run.id" class="eval-run">
        <div class="eval-run-head">
          <strong>
            Hit@{{ run.k }} {{ Math.round(run.hitRate * 100) }}%
            <span v-if="run.status !== 'done'" class="muted small">
              · {{ run.status }} {{ run.progress }}/{{ run.total }}
            </span>
          </strong>
          <span class="muted small">
            {{ run.hitAtK }}/{{ run.total }} · {{ new Date(run.createdAt).toLocaleString() }}
          </span>
        </div>
        <p v-if="run.settings && Object.keys(run.settings).length" class="muted small">
          策略覆盖：{{ JSON.stringify(run.settings) }}
        </p>
        <p v-if="run.error" class="notice error">{{ run.error }}</p>
        <div class="eval-details">
          <span v-for="item in run.detail" :key="item.caseId" class="badge" :class="{ ok: item.hit }">
            {{ item.hit ? '✓' : '✗' }} {{ item.question.slice(0, 22) }}
          </span>
        </div>
      </div>
    </div>

    <div v-if="runs.filter((run) => run.status === 'done').length >= 2" class="eval-compare">
      <div class="eval-run-bar">
        <label class="field grow">
          <span>基线</span>
          <select v-model="compareBase">
            <option
              v-for="run in runs.filter((item) => item.status === 'done')"
              :key="run.id"
              :value="run.id"
            >
              Hit@{{ run.k }} {{ Math.round(run.hitRate * 100) }}% ·
              {{ new Date(run.createdAt).toLocaleString() }}
            </option>
          </select>
        </label>
        <label class="field grow">
          <span>对比</span>
          <select v-model="compareTarget">
            <option
              v-for="run in runs.filter((item) => item.status === 'done')"
              :key="run.id"
              :value="run.id"
            >
              Hit@{{ run.k }} {{ Math.round(run.hitRate * 100) }}% ·
              {{ new Date(run.createdAt).toLocaleString() }}
            </option>
          </select>
        </label>
        <button class="button primary" :disabled="comparing" @click="compare">
          {{ comparing ? '对比中…' : '对比' }}
        </button>
      </div>

      <div v-if="comparison" class="eval-run">
        <div class="eval-run-head">
          <strong>
            命中率 {{ Math.round(comparison.base.hitRate * 100) }}% →
            {{ Math.round(comparison.target.hitRate * 100) }}%
            <span class="badge" :class="{ ok: comparison.delta > 0 }">
              {{ comparison.delta >= 0 ? '+' : '' }}{{ Math.round(comparison.delta * 100) }}pp
            </span>
          </strong>
          <span class="muted small">
            提升 {{ comparison.improved }} · 回退 {{ comparison.regressed }} · 不变
            {{ comparison.unchanged }}
          </span>
        </div>
        <div class="table">
          <div class="table-row table-head eval-compare-row">
            <span>问题</span>
            <span>基线</span>
            <span>对比</span>
            <span>变化</span>
          </div>
          <div v-for="row in comparison.rows" :key="row.caseId" class="table-row eval-compare-row">
            <span>{{ row.question }}</span>
            <span>{{ row.baseHit ? '✓' : '✗' }}</span>
            <span>{{ row.targetHit ? '✓' : '✗' }}</span>
            <span class="badge" :class="{ ok: row.change === 'improved' }">
              {{ row.change === 'improved' ? '提升' : row.change === 'regressed' ? '回退' : '不变' }}
            </span>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
