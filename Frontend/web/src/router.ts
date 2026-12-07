import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from './stores/auth'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/chat' },
    { path: '/login', component: () => import('./views/Login.vue'), meta: { public: true } },
    { path: '/register', component: () => import('./views/Register.vue'), meta: { public: true } },
    { path: '/chat', component: () => import('./views/Chat.vue') },
    { path: '/admin', component: () => import('./views/Admin.vue'), meta: { admin: true } }
  ]
})

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  if (!auth.initialized) await auth.bootstrap()
  if (to.meta.public) return true
  if (!auth.user) return { path: '/login', query: { redirect: to.fullPath } }
  if (to.meta.admin && auth.user.role !== 'admin') return { path: '/chat' }
  return true
})

export default router
