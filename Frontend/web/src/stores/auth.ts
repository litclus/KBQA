import { defineStore } from 'pinia'
import type { UserPublic } from '@kbqa/shared'
import { api, ApiError } from '../lib/api'

interface RegisterPayload {
  username: string
  email: string
  password: string
  captchaId: string
  captchaText: string
}

export const useAuthStore = defineStore('auth', {
  state: () => ({
    user: null as UserPublic | null,
    initialized: false,
    loading: false,
    error: ''
  }),
  getters: {
    isAdmin: (state) => state.user?.role === 'admin'
  },
  actions: {
    async bootstrap() {
      if (this.initialized) return
      try {
        const result = await api<{ user: UserPublic }>('/auth/me', { retry: false })
        this.user = result.user
      } catch {
        try {
          const result = await api<{ user: UserPublic }>('/auth/refresh', {
            method: 'POST',
            retry: false
          })
          this.user = result.user
        } catch {
          this.user = null
        }
      } finally {
        this.initialized = true
      }
    },
    async login(username: string, password: string) {
      this.loading = true
      this.error = ''
      try {
        const result = await api<{ user: UserPublic }>('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username, password }),
          retry: false
        })
        this.user = result.user
        this.initialized = true
        return true
      } catch (error) {
        this.error = error instanceof ApiError ? error.message : '登录失败'
        return false
      } finally {
        this.loading = false
      }
    },
    async register(payload: RegisterPayload) {
      this.loading = true
      this.error = ''
      try {
        const result = await api<{ user: UserPublic }>('/auth/register', {
          method: 'POST',
          body: JSON.stringify(payload),
          retry: false
        })
        this.user = result.user
        this.initialized = true
        return true
      } catch (error) {
        this.error = error instanceof ApiError ? error.message : '注册失败'
        return false
      } finally {
        this.loading = false
      }
    },
    async logout() {
      await api('/auth/logout', { method: 'POST', retry: false }).catch(() => undefined)
      this.user = null
    }
  }
})
