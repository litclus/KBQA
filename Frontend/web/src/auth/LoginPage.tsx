import { useState, type FormEvent } from 'react'
import styles from './LoginPage.module.css'

export const LoginPage = () => {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!username.trim() || !password) return
    setLoading(true)
    setError('')
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ username: username.trim(), password }),
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          data?: { message?: string }
          message?: string
          statusMessage?: string
        }
        throw new Error(
          body.data?.message || body.message || body.statusMessage || '登录失败'
        )
      }
      const params = new URLSearchParams(window.location.search)
      window.location.href = params.get('next') || '/'
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className={styles.page}>
      <section className={styles.card}>
        <div className={styles.brand}>
          <span className={styles.name}>KBQA</span>
          <span className={styles.sub}>知识库问答</span>
        </div>
        <form className={styles.form} onSubmit={submit}>
          <label className={styles.field}>
            <span>用户名或邮箱</span>
            <input
              autoComplete="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="请输入账号"
              autoFocus
            />
          </label>
          <label className={styles.field}>
            <span>密码</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="请输入密码"
            />
          </label>
          {error ? <p className={styles.error}>{error}</p> : null}
          <button className={styles.submit} type="submit" disabled={loading}>
            {loading ? '登录中…' : '登录'}
          </button>
        </form>
        <p className={styles.hint}>登录后进入 KBQA 对话</p>
      </section>
    </main>
  )
}
