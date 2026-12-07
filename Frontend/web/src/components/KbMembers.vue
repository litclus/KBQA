<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import type { Kb, KbRole } from '@kbqa/shared'
import { api, ApiError } from '../lib/api'

interface Member {
  userId: string
  username: string
  email?: string | null
  role: KbRole
}

const props = defineProps<{ kbs: Kb[] }>()
const selectedKbId = ref(props.kbs[0]?.id ?? '')
const members = ref<Member[]>([])
const username = ref('')
const role = ref<KbRole>('viewer')
const error = ref('')
const message = ref('')
const busy = ref(false)

async function load() {
  if (!selectedKbId.value) return
  try {
    const result = await api<{ members: Member[] }>(`/kbs/${selectedKbId.value}/members`)
    members.value = result.members
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '加载成员失败'
  }
}

async function add() {
  if (!username.value.trim()) return
  busy.value = true
  error.value = ''
  message.value = ''
  try {
    await api(`/kbs/${selectedKbId.value}/members`, {
      method: 'POST',
      body: JSON.stringify({ username: username.value.trim(), role: role.value })
    })
    username.value = ''
    message.value = '成员已添加/更新'
    await load()
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '添加失败'
  } finally {
    busy.value = false
  }
}

async function changeRole(member: Member, next: KbRole) {
  try {
    await api(`/kbs/${selectedKbId.value}/members/${member.userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ role: next })
    })
    await load()
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '修改角色失败'
  }
}

async function remove(member: Member) {
  if (!window.confirm(`移除成员 ${member.username}？`)) return
  try {
    await api(`/kbs/${selectedKbId.value}/members/${member.userId}`, { method: 'DELETE' })
    await load()
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '移除失败'
  }
}

watch(selectedKbId, load)
onMounted(load)
</script>

<template>
  <section class="card">
    <div class="card-head">
      <div>
        <h3>成员</h3>
        <p class="muted small">owner 管理成员；至少保留一个 owner。</p>
      </div>
      <label class="field doc-kb-select">
        <span>知识库</span>
        <select v-model="selectedKbId">
          <option v-for="kb in kbs" :key="kb.id" :value="kb.id">{{ kb.name }}</option>
        </select>
      </label>
    </div>

    <p v-if="error" class="notice error">{{ error }}</p>
    <p v-if="message" class="notice">{{ message }}</p>

    <div class="crawl-kb">
      <label class="field grow">
        <span>用户名或邮箱</span>
        <input v-model="username" placeholder="添加已注册用户" />
      </label>
      <label class="field crawl-number">
        <span>角色</span>
        <select v-model="role">
          <option value="viewer">viewer</option>
          <option value="editor">editor</option>
          <option value="owner">owner</option>
        </select>
      </label>
      <button class="button primary" :disabled="busy" @click="add">添加</button>
    </div>

    <div class="table">
      <div class="table-row table-head member-row">
        <span>用户</span>
        <span>邮箱</span>
        <span>角色</span>
        <span />
      </div>
      <div v-for="member in members" :key="member.userId" class="table-row member-row">
        <span>{{ member.username }}</span>
        <span class="muted small">{{ member.email || '—' }}</span>
        <span>
          <select
            :value="member.role"
            class="inline-select"
            @change="changeRole(member, ($event.target as HTMLSelectElement).value as KbRole)"
          >
            <option value="viewer">viewer</option>
            <option value="editor">editor</option>
            <option value="owner">owner</option>
          </select>
        </span>
        <span class="row-actions">
          <button class="button ghost danger" @click="remove(member)">移除</button>
        </span>
      </div>
      <p v-if="!members.length" class="muted pad">暂无成员</p>
    </div>
  </section>
</template>
