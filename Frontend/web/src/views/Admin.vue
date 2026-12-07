<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { Kb } from '@kbqa/shared'
import { useAuthStore } from '../stores/auth'
import { api, ApiError } from '../lib/api'
import { notify } from '../lib/toast'
import CrawlConsole from '../components/CrawlConsole.vue'
import DocumentList from '../components/DocumentList.vue'
import SearchDebug from '../components/SearchDebug.vue'
import SystemStatus from '../components/SystemStatus.vue'
import Alerts from '../components/Alerts.vue'
import MetricsTrend from '../components/MetricsTrend.vue'
import KbSettings from '../components/KbSettings.vue'
import KbMembers from '../components/KbMembers.vue'
import ApiKeys from '../components/ApiKeys.vue'
import EvalPanel from '../components/EvalPanel.vue'
import AuditLog from '../components/AuditLog.vue'

const auth = useAuthStore()
const kbs = ref<Kb[]>([])
const name = ref('')
const description = ref('')
const loading = ref(true)
const busy = ref(false)
const error = ref('')
const health = ref<{ ok: boolean; db: boolean; redis: boolean } | null>(null)

async function load() {
  loading.value = true
  try {
    const [kbResult, healthResult] = await Promise.all([
      api<{ kbs: Kb[] }>('/kbs'),
      api<{ ok: boolean; db: boolean; redis: boolean }>('/health').catch(() => null)
    ])
    kbs.value = kbResult.kbs
    health.value = healthResult
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '加载失败'
  } finally {
    loading.value = false
  }
}

async function createKb() {
  if (!name.value.trim()) return
  busy.value = true
  error.value = ''
  try {
    const result = await api<{ kb: Kb }>('/kbs', {
      method: 'POST',
      body: JSON.stringify({ name: name.value.trim(), description: description.value.trim() || undefined })
    })
    kbs.value.unshift(result.kb)
    name.value = ''
    description.value = ''
    notify('知识库已创建', 'success')
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '创建失败'
    notify(error.value, 'error')
  } finally {
    busy.value = false
  }
}

async function removeKb(kb: Kb) {
  if (!window.confirm(`删除知识库「${kb.name}」？对应 schema 和角色会一起删除。`)) return
  busy.value = true
  error.value = ''
  try {
    await api(`/kbs/${kb.id}`, { method: 'DELETE' })
    kbs.value = kbs.value.filter((item) => item.id !== kb.id)
    notify('知识库已删除', 'success')
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '删除失败'
    notify(error.value, 'error')
  } finally {
    busy.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="app-shell">
    <aside class="sidebar">
      <div class="sidebar-head">
        <div class="brand compact">
          <span class="brand-mark">K</span>
          <span>KBQA Admin</span>
        </div>
      </div>
      <nav class="admin-nav">
        <RouterLink to="/chat" class="nav-item">← 返回问答</RouterLink>
        <span class="nav-item active">知识库</span>
        <span class="nav-item disabled">爬取任务（Phase 2）</span>
        <span class="nav-item disabled">文档与召回（Phase 3）</span>
      </nav>
      <div class="sidebar-foot">
        <div class="user-chip">
          <span class="avatar">{{ auth.user?.username?.slice(0, 1).toUpperCase() }}</span>
          <span>{{ auth.user?.username }} · admin</span>
        </div>
      </div>
    </aside>

    <main class="main-panel admin-panel">
      <header class="topbar">
        <div>
          <p class="eyebrow">Admin</p>
          <h2>系统与知识库</h2>
        </div>
        <div class="health">
          <span class="status-dot" :class="{ ok: health?.db }" /> DB
          <span class="status-dot" :class="{ ok: health?.redis }" /> Redis
        </div>
      </header>

      <div class="admin-content">
        <p v-if="error" class="notice error">{{ error }}</p>

        <section class="card">
          <div class="card-head">
            <div>
              <h3>创建知识库</h3>
              <p class="muted small">会创建独立 schema、NOLOGIN owner 角色，并授权给运行时角色。</p>
            </div>
          </div>
          <div class="form-row">
            <label class="field grow">
              <span>名称</span>
              <input v-model="name" placeholder="例如：产品文档" />
            </label>
            <label class="field grow">
              <span>描述（可选）</span>
              <input v-model="description" placeholder="这个知识库收录什么" />
            </label>
            <button class="button primary" :disabled="busy" @click="createKb">创建</button>
          </div>
        </section>

        <section class="card">
          <div class="card-head">
            <div>
              <h3>知识库</h3>
              <p class="muted small">删除时 schema、角色和成员关系会在一个事务里清理。</p>
            </div>
            <span class="badge">{{ kbs.length }}</span>
          </div>

          <p v-if="loading" class="muted">加载中…</p>
          <div v-else class="table">
            <div class="table-row table-head">
              <span>名称</span>
              <span>Schema / 角色</span>
              <span>状态</span>
              <span />
            </div>
            <div v-for="kb in kbs" :key="kb.id" class="table-row">
              <span>
                <strong>{{ kb.name }}</strong>
                <small v-if="kb.description" class="muted block">{{ kb.description }}</small>
              </span>
              <span class="mono small">{{ kb.schemaName }}<br />{{ kb.roleName }}</span>
              <span><span class="badge">{{ kb.status }}</span></span>
              <span class="row-actions">
                <button class="button ghost danger" :disabled="busy" @click="removeKb(kb)">删除</button>
              </span>
            </div>
            <p v-if="!kbs.length" class="muted pad">还没有知识库。</p>
          </div>
        </section>

        <SystemStatus />

        <Alerts />

        <MetricsTrend />

        <KbSettings :kbs="kbs" />

        <KbMembers :kbs="kbs" />

        <ApiKeys :kbs="kbs" />

        <SearchDebug :kbs="kbs" />

        <CrawlConsole :kbs="kbs" />

        <DocumentList :kbs="kbs" />

        <EvalPanel :kbs="kbs" />

        <AuditLog />

        <section class="card">
          <div class="card-head">
            <div>
              <h3>阶段进度</h3>
              <p class="muted small">Phase 1 已完成；Phase 2 接入爬取与 WS。</p>
            </div>
          </div>
          <ul class="checklist">
            <li class="done">Monorepo、Shared 类型、Nuxt API 骨架</li>
            <li class="done">注册/登录/验证码、JWT + 刷新令牌</li>
            <li class="done">知识库 schema/角色创建与删除</li>
            <li class="done">models / parser / node+playwright 基础镜像</li>
            <li class="done">Phase 2：爬取配方、Playwright Worker、WS 登录/验证码回传</li>
            <li>Phase 3：章节解析、内容分析、pgvector + BM25、对话流</li>
          </ul>
        </section>
      </div>
    </main>
  </div>
</template>
