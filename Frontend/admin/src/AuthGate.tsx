import { useEffect, useState, type ReactNode } from 'react'

type User = { username: string; role: string }

export const AuthGate = ({ children }: { children: ReactNode }) => {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    fetch('/api/auth/me', { credentials: 'include' })
      .then(async (response) => {
        if (!response.ok) {
          const next = `${window.location.pathname}${window.location.search}`
          window.location.replace(`/login?next=${encodeURIComponent(next)}`)
          return
        }
        const body = (await response.json()) as { user?: User }
        if (body.user?.role !== 'admin') {
          window.location.replace('/')
          return
        }
        setReady(true)
      })
      .catch(() => {
        window.location.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`)
      })
  }, [])
  if (!ready) {
    return <div style={{ padding: 40, color: 'var(--dsw-alias-label-tertiary)' }}>正在验证管理员权限…</div>
  }
  return <>{children}</>
}
