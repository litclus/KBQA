<script setup lang="ts">
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth'

const auth = useAuthStore()
const router = useRouter()
const route = useRoute()
const username = ref('')
const password = ref('')

async function submit() {
  if (!username.value || !password.value) {
    auth.error = '请填写用户名和密码'
    return
  }
  if (await auth.login(username.value, password.value)) {
    const target = typeof route.query.redirect === 'string' ? route.query.redirect : '/chat'
    await router.replace(target)
  }
}
</script>

<template>
  <main class="auth-page">
    <section class="auth-card">
      <div class="brand">
        <span class="brand-mark">K</span>
        <div>
          <h1>KBQA</h1>
          <p>知识库问答系统</p>
        </div>
      </div>

      <form class="stack" @submit.prevent="submit">
        <label class="field">
          <span>用户名或邮箱</span>
          <input v-model="username" autocomplete="username" placeholder="请输入账号" />
        </label>
        <label class="field">
          <span>密码</span>
          <input
            v-model="password"
            type="password"
            autocomplete="current-password"
            placeholder="请输入密码"
          />
        </label>
        <p v-if="auth.error" class="error">{{ auth.error }}</p>
        <button class="button primary full" type="submit" :disabled="auth.loading">
          {{ auth.loading ? '登录中…' : '登录' }}
        </button>
      </form>

      <p class="muted center">
        还没有账号？<RouterLink to="/register">创建账号</RouterLink>
      </p>
    </section>
  </main>
</template>
