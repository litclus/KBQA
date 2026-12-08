import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AdminLayout } from './AdminLayout'
import { AuthGate } from './AuthGate'
import { ToastHost } from './toast'
import { KbsPage } from './pages/KbsPage'
import { SettingsPage } from './pages/SettingsPage'
import { ProvidersPage } from './pages/ProvidersPage'
import { CrawlPage } from './pages/CrawlPage'
import { DocsPage } from './pages/DocsPage'
import { EvalPage } from './pages/EvalPage'
import { AccessPage } from './pages/AccessPage'
import { SystemPage } from './pages/SystemPage'
import { AuditPage } from './pages/AuditPage'
import { GraphPage } from './pages/GraphPage'
import './theme.css'
import './admin.css'

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <BrowserRouter basename="/admin">
      <AuthGate>
        <Routes>
          <Route element={<AdminLayout />}>
            <Route index element={<Navigate to="kbs" replace />} />
            <Route path="kbs" element={<KbsPage />} />
            <Route path="graph" element={<GraphPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="providers" element={<ProvidersPage />} />
            <Route path="crawl" element={<CrawlPage />} />
            <Route path="docs" element={<DocsPage />} />
            <Route path="eval" element={<EvalPage />} />
            <Route path="access" element={<AccessPage />} />
            <Route path="system" element={<SystemPage />} />
            <Route path="audit" element={<AuditPage />} />
            <Route path="*" element={<Navigate to="kbs" replace />} />
          </Route>
        </Routes>
      </AuthGate>
      <ToastHost />
    </BrowserRouter>
  </StrictMode>
)
