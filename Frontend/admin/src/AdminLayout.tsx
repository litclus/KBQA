import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import styles from './Sider.module.css'

const NAV = [
  { to: '/kbs', label: '知识库', icon: 'M4 5.5A1.5 1.5 0 0 1 5.5 4H10v16H5.5A1.5 1.5 0 0 1 4 18.5zM14 4h4.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H14z' },
  { to: '/graph', label: '知识图谱', icon: 'M12 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM5 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 9v3M8 15l2-3M16 15l-2-3' },
  { to: '/settings', label: '知识库配置', icon: 'M4 7h16M4 12h16M4 17h16' },
  { to: '/providers', label: 'API 配置', icon: 'M21 8a5 5 0 0 1-6.5 4.8L8 19.3A2 2 0 1 1 5 16.3l6.5-6.5A5 5 0 1 1 21 8z' },
  { to: '/crawl', label: '爬取任务', icon: 'M12 4a8 8 0 1 0 8 8M3 12l3-3m15 3-3-3M12 4v4m0 8v4' },
  { to: '/docs', label: '文档与召回', icon: 'M7 3h7l4 4v14H7zM14 3v4h4M10 12h6M10 16h6' },
  { to: '/eval', label: '评测', icon: 'M5 4v16M5 7h6l2 2h6v6h-6l-2-2H5' },
  { to: '/access', label: '成员与 API Key', icon: 'M9 8a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM3 20a6 6 0 0 1 12 0M16 8h5M16 12h5M16 16h3' },
  { to: '/system', label: '系统与告警', icon: 'M3 12h4l2-5 3 10 2-5h7' },
  { to: '/audit', label: '审计日志', icon: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5' }
]

export const AdminLayout = () => {
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem('kbqa:theme-preference')
    return saved === 'dark' || (saved !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)
  })
  const location = useLocation()
  const current = NAV.find((item) => location.pathname.startsWith(item.to))
  const title = current?.label ?? '管理后台'

  useEffect(() => {
    if (dark) document.body.dataset.dsDarkTheme = ''
    else delete document.body.dataset.dsDarkTheme
    localStorage.setItem('kbqa:theme-preference', dark ? 'dark' : 'light')
  }, [dark])

  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => undefined)
    window.location.href = '/login'
  }

  return (
    <div className="shell">
      <aside className={styles.sider}>
        <div className={styles.top}>
          <div className={styles.appName}>
            KBQA
            <span className={styles.adminBadge}>Admin</span>
          </div>
        </div>

        <div className={styles.listWrap}>
          <div className={styles.list}>
            <div className={styles.section}>
              <div className={styles.sectionHeader}>管理</div>
              {NAV.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) => `${styles.settings}${isActive ? ` ${styles.active}` : ''}`}
                >
                  <span className={styles.settingsIcon}>
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6">
                      <path d={item.icon} />
                    </svg>
                  </span>
                  <span className={styles.settingsLabel}>{item.label}</span>
                </NavLink>
              ))}
            </div>
          </div>
        </div>

        <div className={styles.bottom}>
          <a className={styles.settings} href={__WEB_URL__}>
            <span className={styles.settingsIcon}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
            </span>
            <span className={styles.settingsLabel}>返回问答</span>
          </a>
          <button className={styles.settings} type="button" onClick={() => setDark((value) => !value)}>
            <span className={styles.settingsIcon}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
              </svg>
            </span>
            <span className={styles.settingsLabel}>{dark ? '浅色主题' : '深色主题'}</span>
          </button>
          <button className={styles.settings} type="button" onClick={logout}>
            <span className={styles.settingsIcon}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
              </svg>
            </span>
            <span className={styles.settingsLabel}>退出登录</span>
          </button>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <p className="eyebrow">Admin</p>
            <h1>{title}</h1>
          </div>
        </header>
        <nav className="mobile-nav">
          {NAV.map((item) => (
            <NavLink key={item.to} to={item.to} className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="content">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
