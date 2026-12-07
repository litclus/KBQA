<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { AuthField, CrawlJob, CrawlTarget, DocCandidate, Kb } from '@kbqa/shared'
import { api, ApiError } from '../lib/api'

const props = defineProps<{ kbs: Kb[] }>()

interface CrawlEvent {
  type: string
  jobId?: string
  at?: string
  [key: string]: unknown
}

interface JobComparison {
  base: { id: string; status: string; createdAt: string; pages: number; ingested: number }
  target: { id: string; status: string; createdAt: string; pages: number; ingested: number }
  added: number
  removed: number
  changed: number
  unchanged: number
  rows: Array<{
    url: string
    baseTitle: string | null
    targetTitle: string | null
    baseStatus: string | null
    targetStatus: string | null
    change: 'added' | 'removed' | 'changed' | 'same'
  }>
}

interface JobDetail {
  job: CrawlJob
  summary: {
    pages: number
    byStatus: Record<string, number>
    documents: number
    sections: number
    chunks: number
  }
  documents: Array<{
    id: string
    title: string
    url: string | null
    status: string
    version: number
    sections: number
    chunks: number
    updatedAt: string
  }>
}

const selectedKbId = ref(props.kbs[0]?.id ?? '')
const seedUrl = ref('')
const maxPages = ref(20)
const confirmDocs = ref(true)
const rememberLogin = ref(false)
const scheduleMinutes = ref<number | null>(null)
const schedules = ref<Record<string, number | null>>({})
const targets = ref<CrawlTarget[]>([])
const jobs = ref<CrawlJob[]>([])
const jobId = ref('')
const status = ref('idle')
const events = ref<CrawlEvent[]>([])
const screenshot = ref('')
const auth = ref<{
  screenshot?: string
  captcha?: string
  fields: AuthField[]
  values: Record<string, string>
} | null>(null)
const docs = ref<DocCandidate[]>([])
const selectedDocs = ref<string[]>([])
const progress = ref({ done: 0, queued: 0 })
const compareBaseJob = ref('')
const compareTargetJob = ref('')
const jobComparison = ref<JobComparison | null>(null)
const comparingJobs = ref(false)
const jobDetail = ref<JobDetail | null>(null)
const detailLoading = ref(false)
const error = ref('')
const busy = ref(false)
let socket: WebSocket | null = null

const selectedKb = computed(() => props.kbs.find((kb) => kb.id === selectedKbId.value))

watch(
  () => props.kbs,
  (list) => {
    if (!selectedKbId.value && list[0]) selectedKbId.value = list[0].id
  },
  { deep: true }
)

watch(selectedKbId, () => {
  closeSocket()
  auth.value = null
  docs.value = []
  events.value = []
  screenshot.value = ''
  status.value = 'idle'
  void loadTargets()
  void loadJobs()
})

async function loadTargets() {
  if (!selectedKbId.value) return
  try {
    const result = await api<{ targets: CrawlTarget[] }>(
      `/kbs/${selectedKbId.value}/crawl-targets`
    )
    targets.value = result.targets
    for (const target of result.targets) {
      if (!(target.id in schedules.value)) schedules.value[target.id] = target.scheduleMinutes ?? null
    }
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '加载爬取目标失败'
  }
}

async function loadJobs() {
  if (!selectedKbId.value) return
  try {
    const result = await api<{ jobs: CrawlJob[] }>(`/kbs/${selectedKbId.value}/crawl-jobs`)
    jobs.value = result.jobs
    if (!jobId.value && result.jobs[0]) jobId.value = result.jobs[0].id
    if (!compareTargetJob.value && result.jobs[0]) compareTargetJob.value = result.jobs[0].id
    if (!compareBaseJob.value && result.jobs[1]) compareBaseJob.value = result.jobs[1].id
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '加载任务失败'
  }
}

function recipeFor(url: string) {
  return {
    seedUrls: [url],
    maxPages: maxPages.value,
    maxDepth: 2,
    delayMs: 300,
    waitUntil: 'networkidle',
    auth: { mode: rememberLogin.value ? 'storageState' : 'interactive' },
    documentPolicy: {
      discover: true,
      autoInclude: false,
      confirm: confirmDocs.value,
      extensions: ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.csv'],
      maxFileSizeMB: 50
    }
  }
}

async function createTarget() {
  if (!selectedKbId.value || !seedUrl.value.trim()) {
    error.value = '请输入入口 URL'
    return
  }
  busy.value = true
  error.value = ''
  try {
    const result = await api<{ target: CrawlTarget }>(
      `/kbs/${selectedKbId.value}/crawl-targets`,
      {
        method: 'POST',
        body: JSON.stringify({
          name: new URL(seedUrl.value).hostname,
          recipe: recipeFor(seedUrl.value.trim()),
          scheduleMinutes: Number(scheduleMinutes.value) || null
        })
      }
    )
    targets.value.unshift(result.target)
    seedUrl.value = ''
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '创建爬取目标失败'
  } finally {
    busy.value = false
  }
}

async function startJob(target: CrawlTarget) {
  busy.value = true
  error.value = ''
  try {
    const result = await api<{ job: CrawlJob }>(`/kbs/${selectedKbId.value}/crawl-jobs`, {
      method: 'POST',
      body: JSON.stringify({ targetId: target.id })
    })
    jobs.value.unshift(result.job)
    jobId.value = result.job.id
    await connect(result.job.id)
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '启动任务失败'
  } finally {
    busy.value = false
  }
}

async function watchJob(job: CrawlJob) {
  jobId.value = job.id
  await connect(job.id)
}

async function loadJobDetail(job: CrawlJob) {
  detailLoading.value = true
  error.value = ''
  try {
    const result = await api<JobDetail>(`/crawl/jobs/${job.id}/detail`)
    jobDetail.value = result
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '加载任务详情失败'
  } finally {
    detailLoading.value = false
  }
}

async function compareJobs() {
  if (!compareBaseJob.value || !compareTargetJob.value) return
  comparingJobs.value = true
  error.value = ''
  try {
    const result = await api<{ comparison: JobComparison }>(
      `/crawl/jobs/${compareBaseJob.value}/compare?with=${compareTargetJob.value}`
    )
    jobComparison.value = result.comparison
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '任务对比失败'
  } finally {
    comparingJobs.value = false
  }
}

async function replayJob(job: CrawlJob) {
  if (!job.targetId) return
  busy.value = true
  error.value = ''
  try {
    const result = await api<{ job: CrawlJob }>(`/crawl/jobs/${job.id}/replay`, {
      method: 'POST'
    })
    jobs.value.unshift(result.job)
    jobId.value = result.job.id
    await connect(result.job.id)
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '重放失败'
  } finally {
    busy.value = false
  }
}

async function saveSchedule(target: CrawlTarget) {
  busy.value = true
  error.value = ''
  try {
    const value = schedules.value[target.id]
    const result = await api<{ target: CrawlTarget }>(
      `/kbs/${selectedKbId.value}/crawl-targets/${target.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ scheduleMinutes: Number(value) || null })
      }
    )
    const index = targets.value.findIndex((item) => item.id === target.id)
    if (index >= 0) targets.value[index] = result.target
    schedules.value[target.id] = result.target.scheduleMinutes ?? null
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '保存定时失败'
  } finally {
    busy.value = false
  }
}

async function toggleTarget(target: CrawlTarget) {
  busy.value = true
  error.value = ''
  try {
    const result = await api<{ target: CrawlTarget }>(
      `/kbs/${selectedKbId.value}/crawl-targets/${target.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !target.enabled })
      }
    )
    const index = targets.value.findIndex((item) => item.id === target.id)
    if (index >= 0) targets.value[index] = result.target
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '更新目标失败'
  } finally {
    busy.value = false
  }
}

async function connect(id: string) {
  closeSocket()
  events.value = []
  screenshot.value = ''
  auth.value = null
  docs.value = []
  status.value = 'connecting'
  try {
    const ticket = await api<{ ticket: string }>(`/crawl/jobs/${id}/ws-ticket`, {
      method: 'POST'
    })
    const configured = import.meta.env.VITE_WS_URL as string | undefined
    const base =
      configured && configured.length > 0
        ? configured
        : `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}`
    socket = new WebSocket(`${base}/ws?ticket=${encodeURIComponent(ticket.ticket)}`)
    socket.onopen = () => {
      status.value = 'live'
    }
    socket.onmessage = (message) => {
      try {
        handleEvent(JSON.parse(message.data) as CrawlEvent)
      } catch {
        // Ignore malformed frames.
      }
    }
    socket.onclose = () => {
      if (status.value !== 'done' && status.value !== 'failed') status.value = 'disconnected'
    }
  } catch (err) {
    status.value = 'error'
    error.value = err instanceof ApiError ? err.message : '连接 WS 失败'
  }
}

function handleEvent(event: CrawlEvent) {
  events.value.push(event)
  if (events.value.length > 200) events.value.shift()

  if (event.type === 'page.navigated' && typeof event.screenshot === 'string') {
    screenshot.value = event.screenshot
  }
  if (event.type === 'job.progress') {
    progress.value = {
      done: Number(event.done || 0),
      queued: Number(event.queued || 0)
    }
  }
  if (event.type === 'auth.required') {
    const fields = (event.fields as AuthField[]) || []
    const values: Record<string, string> = {}
    for (const field of fields) values[field.name] = ''
    auth.value = {
      screenshot: event.screenshot as string | undefined,
      captcha: event.captcha as string | undefined,
      fields,
      values
    }
    if (event.screenshot) screenshot.value = String(event.screenshot)
    status.value = '等待登录'
  }
  if (event.type === 'auth.result') {
    if (event.ok) auth.value = null
    status.value = event.ok ? 'live' : '等待登录'
  }
  if (event.type === 'docs.found') {
    docs.value = (event.docs as DocCandidate[]) || []
    selectedDocs.value = docs.value.map((doc) => doc.id)
    status.value = '等待选择文档'
  }
  if (event.type === 'job.finished') {
    status.value = 'done'
    void loadJobs()
  }
  if (event.type === 'job.failed') {
    status.value = 'failed'
    error.value = String(event.error || '任务失败')
  }
}

function sendInput(payload: unknown) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    error.value = 'WS 未连接'
    return
  }
  socket.send(JSON.stringify(payload))
}

function submitAuth() {
  if (!auth.value) return
  sendInput({ type: 'auth.submit', values: auth.value.values })
  status.value = '登录中…'
}

function submitDocs() {
  sendInput({ type: 'docs.select', ids: selectedDocs.value })
  docs.value = []
  status.value = 'live'
}

function skipDocs() {
  sendInput({ type: 'docs.select', ids: [] })
  docs.value = []
  status.value = 'live'
}

async function cancelCurrent() {
  if (!jobId.value) return
  await api(`/crawl/jobs/${jobId.value}/cancel`, { method: 'POST' }).catch(() => undefined)
  status.value = 'cancelling'
}

function closeSocket() {
  if (socket) {
    socket.onclose = null
    socket.close()
    socket = null
  }
}

onBeforeUnmount(closeSocket)

void loadTargets()
void loadJobs()
</script>

<template>
  <section class="card">
    <div class="card-head">
      <div>
        <h3>爬取</h3>
        <p class="muted small">Playwright 抓取、实时截图、登录/验证码回传、文档发现与勾选。</p>
      </div>
      <span class="badge">{{ status }}</span>
    </div>

    <p v-if="error" class="notice error">{{ error }}</p>

    <div class="crawl-kb">
      <label class="field grow">
        <span>知识库</span>
        <select v-model="selectedKbId">
          <option v-for="kb in kbs" :key="kb.id" :value="kb.id">{{ kb.name }}</option>
        </select>
      </label>
      <label class="field grow">
        <span>入口 URL</span>
        <input v-model="seedUrl" placeholder="https://example.com/docs" />
      </label>
      <label class="field crawl-number">
        <span>最多页面</span>
        <input v-model.number="maxPages" type="number" min="1" max="500" />
      </label>
      <label class="checkline">
        <input v-model="confirmDocs" type="checkbox" />
        发现文档时询问
      </label>
      <label class="checkline" title="首次需人工登录；states 加密保存 7 天">
        <input v-model="rememberLogin" type="checkbox" />
        复用登录状态
      </label>
      <label class="field crawl-number" title="留空表示不定时">
        <span>定时间隔(分钟)</span>
        <input v-model.number="scheduleMinutes" type="number" min="1" max="10080" placeholder="不定时" />
      </label>
      <button class="button primary" :disabled="busy || !selectedKb" @click="createTarget">
        创建目标
      </button>
    </div>

    <div v-if="targets.length" class="target-list">
      <div v-for="target in targets" :key="target.id" class="target-row">
        <div>
          <strong>
            {{ target.name }}
            <span v-if="!target.enabled" class="badge">已停用</span>
          </strong>
          <span class="mono small muted block">{{ target.recipe.seedUrls.join(', ') }}</span>
          <span class="muted small block">
            <template v-if="target.scheduleMinutes">
              每 {{ target.scheduleMinutes }} 分钟；下次
              {{ target.nextRunAt ? new Date(target.nextRunAt).toLocaleString() : '待调度' }}
            </template>
            <template v-else>未设置定时</template>
          </span>
        </div>
        <div class="target-actions">
          <input
            v-model.number="schedules[target.id]"
            class="schedule-input"
            type="number"
            min="1"
            max="10080"
            placeholder="分钟"
          />
          <button class="button ghost" :disabled="busy" @click="saveSchedule(target)">保存定时</button>
          <button class="button ghost" :disabled="busy" @click="toggleTarget(target)">
            {{ target.enabled ? '停用' : '启用' }}
          </button>
          <button class="button ghost" :disabled="busy" @click="startJob(target)">开始爬取</button>
        </div>
      </div>
    </div>

    <div v-if="jobs.length" class="target-list">
      <p class="muted small">最近任务</p>
      <div v-for="job in jobs.slice(0, 5)" :key="job.id" class="target-row">
        <div>
          <strong class="mono small">{{ job.id.slice(0, 8) }}</strong>
          <span class="muted small block">
            {{ job.status }} · {{ new Date(job.createdAt).toLocaleString() }}
          </span>
        </div>
        <div class="target-actions">
          <button class="button ghost" @click="watchJob(job)">查看</button>
          <button class="button ghost" :disabled="detailLoading" @click="loadJobDetail(job)">
            详情
          </button>
          <button class="button ghost" :disabled="busy || !job.targetId" @click="replayJob(job)">
            重放
          </button>
        </div>
      </div>

      <div v-if="jobs.length >= 2" class="eval-run-bar">
        <label class="field grow">
          <span>对比基线</span>
          <select v-model="compareBaseJob">
            <option v-for="job in jobs" :key="job.id" :value="job.id">
              {{ job.id.slice(0, 8) }} · {{ job.status }} ·
              {{ new Date(job.createdAt).toLocaleString() }}
            </option>
          </select>
        </label>
        <label class="field grow">
          <span>对比目标</span>
          <select v-model="compareTargetJob">
            <option v-for="job in jobs" :key="job.id" :value="job.id">
              {{ job.id.slice(0, 8) }} · {{ job.status }} ·
              {{ new Date(job.createdAt).toLocaleString() }}
            </option>
          </select>
        </label>
        <button class="button ghost" :disabled="comparingJobs" @click="compareJobs">
          {{ comparingJobs ? '对比中…' : '对比任务' }}
        </button>
      </div>

      <div v-if="jobComparison" class="eval-run">
        <div class="eval-run-head">
          <strong>
            页面 {{ jobComparison.base.pages }} → {{ jobComparison.target.pages }} ·
            新增 {{ jobComparison.added }} · 删除 {{ jobComparison.removed }} · 变更
            {{ jobComparison.changed }} · 不变 {{ jobComparison.unchanged }}
          </strong>
          <span class="muted small">
            入库 {{ jobComparison.base.ingested }} → {{ jobComparison.target.ingested }}
          </span>
        </div>
        <div class="table">
          <div class="table-row table-head eval-compare-row">
            <span>URL</span>
            <span>基线</span>
            <span>目标</span>
            <span>变化</span>
          </div>
          <div v-for="row in jobComparison.rows.slice(0, 100)" :key="row.url" class="table-row eval-compare-row">
            <span class="mono small">{{ row.url }}</span>
            <span>{{ row.baseStatus || '—' }}</span>
            <span>{{ row.targetStatus || '—' }}</span>
            <span class="badge" :class="{ ok: row.change === 'added' }">{{ row.change }}</span>
          </div>
        </div>
      </div>

      <div v-if="jobDetail" class="eval-run">
        <div class="eval-run-head">
          <strong>
            任务 {{ jobDetail.job.id.slice(0, 8) }} · {{ jobDetail.job.status }}
          </strong>
          <span class="muted small">
            页面 {{ jobDetail.summary.pages }} · 文档 {{ jobDetail.summary.documents }} · 章节
            {{ jobDetail.summary.sections }} · 切块 {{ jobDetail.summary.chunks }}
          </span>
        </div>
        <div class="pipeline">
          <div class="pipeline-node">
            <span class="muted small">任务</span>
            <strong>{{ jobDetail.job.status }}</strong>
          </div>
          <span class="pipeline-arrow">→</span>
          <div class="pipeline-node">
            <span class="muted small">页面</span>
            <strong>{{ jobDetail.summary.pages }}</strong>
          </div>
          <span class="pipeline-arrow">→</span>
          <div class="pipeline-node">
            <span class="muted small">文档</span>
            <strong>{{ jobDetail.summary.documents }}</strong>
          </div>
          <span class="pipeline-arrow">→</span>
          <div class="pipeline-node">
            <span class="muted small">章节</span>
            <strong>{{ jobDetail.summary.sections }}</strong>
          </div>
          <span class="pipeline-arrow">→</span>
          <div class="pipeline-node">
            <span class="muted small">切块</span>
            <strong>{{ jobDetail.summary.chunks }}</strong>
          </div>
        </div>
        <p class="muted small">
          页面状态：
          <span v-for="(count, name) in jobDetail.summary.byStatus" :key="name" class="badge">
            {{ name }} {{ count }}
          </span>
        </p>
        <div class="table">
          <div class="table-row table-head">
            <span>文档</span>
            <span>状态</span>
            <span>版本</span>
            <span>章节 / 切块</span>
          </div>
          <div v-for="doc in jobDetail.documents.slice(0, 50)" :key="doc.id" class="table-row">
            <span>
              {{ doc.title }}
              <small v-if="doc.url" class="muted block mono">{{ doc.url }}</small>
            </span>
            <span class="badge">{{ doc.status }}</span>
            <span>{{ doc.version }}</span>
            <span>{{ doc.sections }} / {{ doc.chunks }}</span>
          </div>
          <p v-if="!jobDetail.documents.length" class="muted pad">该任务还没有入库文档。</p>
        </div>
      </div>
    </div>

    <div class="crawl-layout">
      <div class="crawl-main">
        <div class="crawl-toolbar">
          <span class="mono small">job: {{ jobId || '—' }}</span>
          <span class="mono small">pages {{ progress.done }} · queue {{ progress.queued }}</span>
          <button class="button ghost danger" :disabled="!jobId" @click="cancelCurrent">停止</button>
        </div>

        <div v-if="screenshot" class="crawl-shot">
          <img :src="screenshot" alt="live browser screenshot" />
        </div>
        <div v-else class="crawl-placeholder">启动任务后，这里显示实时页面截图。</div>

        <div v-if="auth" class="auth-box">
          <div class="auth-head">
            <strong>需要登录</strong>
            <span class="muted small">请在下方填写，或刷新验证码后提交。</span>
          </div>
          <div v-if="auth.captcha" class="captcha-preview">
            <img :src="auth.captcha" alt="captcha" />
          </div>
          <div class="auth-fields">
            <label v-for="field in auth.fields" :key="field.name" class="field">
              <span>{{ field.label }}</span>
              <input
                v-model="auth.values[field.name]"
                :type="field.type === 'password' ? 'password' : 'text'"
                :placeholder="field.placeholder || field.name"
              />
            </label>
          </div>
          <button class="button primary" @click="submitAuth">提交登录</button>
        </div>

        <div v-if="docs.length" class="doc-box">
          <div class="auth-head">
            <strong>发现 {{ docs.length }} 个文档</strong>
            <span class="muted small">选择要加入知识库的文件。</span>
          </div>
          <label v-for="doc in docs" :key="doc.id" class="doc-row">
            <input v-model="selectedDocs" type="checkbox" :value="doc.id" />
            <span class="doc-name">{{ doc.title || doc.url }}</span>
            <span class="mono small muted">{{ doc.type }} {{ doc.sizeBytes ? Math.round(doc.sizeBytes / 1024) + 'KB' : '' }}</span>
          </label>
          <div class="doc-actions">
            <button class="button primary" @click="submitDocs">加入选中文档</button>
            <button class="button ghost" @click="skipDocs">跳过</button>
          </div>
        </div>
      </div>

      <div class="crawl-log">
        <div class="crawl-log-head">
          <strong>事件</strong>
          <span class="muted small">{{ events.length }}</span>
        </div>
        <div class="event-list">
          <div v-for="(event, index) in events.slice(-80)" :key="index" class="event-row">
            <span class="mono muted">{{ event.type }}</span>
            <span class="event-detail">
              {{ event.message || event.url || event.title || event.reason || event.error || '' }}
            </span>
          </div>
          <p v-if="!events.length" class="muted small">暂无事件</p>
        </div>
      </div>
    </div>

    <div v-if="jobs.length" class="job-list">
      <div class="job-head">
        <strong>最近任务</strong>
        <span class="muted small">点击查看实时事件</span>
      </div>
      <button v-for="job in jobs" :key="job.id" class="job-row" @click="watchJob(job)">
        <span class="mono small">{{ job.id.slice(0, 8) }}</span>
        <span class="badge">{{ job.status }}</span>
        <span class="muted small">{{ job.stats?.pages ?? 0 }} 页 · {{ job.stats?.documents ?? 0 }} 文档</span>
      </button>
    </div>
  </section>
</template>
