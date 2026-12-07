import { useEffect, useState } from 'react'
import { api } from '../api'
import { toast } from '../toast'
import { errorMessage } from '../useKbs'

type Log = {
  id: string
  action: string
  detail?: Record<string, unknown>
  ip?: string | null
  username?: string | null
  kbName?: string | null
  createdAt: string
}

export const AuditPage = () => {
  const [logs, setLogs] = useState<Log[]>([])

  useEffect(() => {
    api<{ logs: Log[] }>('/admin/audit?limit=100')
      .then((result) => setLogs(result.logs))
      .catch((error) => toast(errorMessage(error, '加载审计失败'), 'error'))
  }, [])

  return (
    <section className="card">
      <div className="card-head">
        <div><h3>审计日志</h3><p className="muted small">登录、知识库、爬取、评测和 API Key 操作。</p></div>
        <span className="badge">{logs.length}</span>
      </div>
      <div className="table">
        <div className="row row-head"><span>动作</span><span>用户 / KB</span><span>IP</span><span>时间</span></div>
        {logs.map((log) => (
          <div className="row" key={log.id}>
            <span>{log.action}<small className="muted" style={{ display: 'block' }}>{JSON.stringify(log.detail ?? {})}</small></span>
            <span className="muted small">{log.username || '—'}{log.kbName ? ` / ${log.kbName}` : ''}</span>
            <span className="muted small">{log.ip || '—'}</span>
            <span className="muted small">{new Date(log.createdAt).toLocaleString()}</span>
          </div>
        ))}
        {!logs.length ? <p className="empty">还没有审计记录。</p> : null}
      </div>
    </section>
  )
}
