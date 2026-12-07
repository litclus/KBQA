import { createRoot } from 'react-dom/client'
import { App } from './app/App.js'
import { AuthGate } from './auth/AuthGate.js'
import { LoginPage } from './auth/LoginPage.js'
import { setupTheme } from './app/theme.js'
import { ensureKatex } from './services/markdown/katex.js'
import './app/theme.css'
import './app/global.css'

ensureKatex()
setupTheme()

const isLogin = window.location.pathname.startsWith('/login')

createRoot(document.getElementById('root') as HTMLElement).render(
  isLogin ? (
    <LoginPage />
  ) : (
    <AuthGate>
      <App />
    </AuthGate>
  )
)
