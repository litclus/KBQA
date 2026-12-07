<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { api } from '../lib/api'

interface Captcha {
  id: string
  svg: string
  expiresIn: number
}

const auth = useAuthStore()
const router = useRouter()
const username = ref('')
const email = ref('')
const password = ref('')
const captchaText = ref('')
const captcha = ref<Captcha | null>(null)
const captchaLoading = ref(false)
const captchaSrc = computed(() =>
  captcha.value
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(captcha.value.svg)}`
    : ''
)

async function loadCaptcha() {
  captchaLoading.value = true
  try {
    captcha.value = await api<Captcha>('/auth/captcha', { retry: false })
    captchaText.value = ''
  } catch {
    captcha.value = null
  } finally {
    captchaLoading.value = false
  }
}

async function submit() {
  if (!captcha.value) {
    auth.error = '验证码加载失败，请刷新'
    return
  }
  if (!username.value || !password.value || !captchaText.value) {
    auth.error = '请填写用户名、密码和验证码'
    return
  }
  if (password.value.length < 8) {
    auth.error = '密码至少 8 位'
    return
  }
  const ok = await auth.register({
    username: username.value,
    email: email.value,
    password: password.value,
    captchaId: captcha.value.id,
    captchaText: captchaText.value
  })
  if (ok) {
    await router.replace('/chat')
  } else {
    await loadCaptcha()
  }
}

onMounted(loadCaptcha)
</script>

<template>
  <main class="auth-page">
    <section class="auth-card">
      <div class="brand">
        <span class="brand-mark">K</span>
        <div>
          <h1>创建账号</h1>
          <p>第一个注册账号会成为管理员</p>
        </div>
      </div>

      <form class="stack" @submit.prevent="submit">
        <label class="field">
          <span>用户名</span>
          <input v-model="username" autocomplete="username" placeholder="3–32 个字符" />
        </label>
        <label class="field">
          <span>邮箱（可选）</span>
          <input v-model="email" type="email" autocomplete="email" placeholder="用于找回账号" />
        </label>
        <label class="field">
          <span>密码</span>
          <input
            v-model="password"
            type="password"
            autocomplete="new-password"
            placeholder="至少 8 位"
          />
        </label>
        <label class="field">
          <span>图形验证码</span>
          <div class="captcha-row">
            <input v-model="captchaText" placeholder="输入图中字符" maxlength="8" />
            <button
              type="button"
              class="captcha-image"
              title="点击刷新"
              :disabled="captchaLoading"
              @click="loadCaptcha"
            >
              <img v-if="captcha" :src="captchaSrc" alt="图形验证码" />
              <span v-else class="muted">加载中</span>
            </button>
          </div>
        </label>
        <p v-if="auth.error" class="error">{{ auth.error }}</p>
        <button class="button primary full" type="submit" :disabled="auth.loading">
          {{ auth.loading ? '注册中…' : '注册' }}
        </button>
      </form>

      <p class="muted center">
        已有账号？<RouterLink to="/login">返回登录</RouterLink>
      </p>
    </section>
  </main>
</template>
