import { useEffect, useState, type ReactNode } from 'react'

type State = 'loading' | 'ready'

export const AuthGate = ({ children }: { children: ReactNode }) => {
  const [state, setState] = useState<State>('loading')

  useEffect(() => {
    let cancelled = false
    fetch('/api/auth/me', { credentials: 'include' })
      .then((response) => {
        if (cancelled) return
        if (response.ok) {
          setState('ready')
          return
        }
        const next = `${window.location.pathname}${window.location.search}`
        window.location.replace(`/login?next=${encodeURIComponent(next)}`)
      })
      .catch(() => {
        if (!cancelled) {
          window.location.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`)
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (state === 'loading') {
    return (
      <div
        style={{
          display: 'grid',
          placeItems: 'center',
          minHeight: '100vh',
          color: 'var(--dsw-alias-label-tertiary)',
          fontFamily: 'var(--dsw-font-family)',
          fontSize: 14,
        }}
      >
        正在验证登录状态…
      </div>
    )
  }

  return <>{children}</>
}
