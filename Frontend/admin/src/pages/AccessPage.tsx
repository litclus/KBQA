import { useEffect, useState } from 'react'
import { api } from '../api'
import { Select } from '../Select'
import { toast } from '../toast'
import { errorMessage, useKbs } from '../useKbs'

type Member = { userId: string; username: string; email?: string | null; role: string }
type ApiKey = { id: string; name: string; kbId?: string | null; kbName?: string | null; scopes: string[]; lastUsedAt?: string | null; expiresAt?: string | null }

export const AccessPage = () => {
  const { kbs } = useKbs()
  const [kbId, setKbId] = useState('')
  const [members, setMembers] = useState<Member[]>([])
  const [keys, setKeys] = useState<ApiKey[]>([])
  const [username, setUsername] = useState('')
  const [role, setRole] = useState('viewer')
  const [keyName, setKeyName] = useState('')
  const [scopes, setScopes] = useState<string[]>(['kb:read'])
  const [createdKey, setCreatedKey] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!kbId && kbs[0]) setKbId(kbs[0].id)
  }, [kbs, kbId])

  const loadMembers = async () => {
    if (!kbId) return
    try {
      const result = await api<{ members: Member[] }>(`/kbs/${kbId}/members`)
      setMembers(result.members)
    } catch (error) {
      toast(errorMessage(error, '加载成员失败'), 'error')
    }
  }

  const loadKeys = async () => {
    try {
      const result = await api<{ keys: ApiKey[] }>('/api-keys')
      setKeys(result.keys)
    } catch (error) {
      toast(errorMessage(error, '加载 API Key 失败'), 'error')
    }
  }

  useEffect(() => {
    void loadMembers()
  }, [kbId])
  useEffect(() => {
    void loadKeys()
  }, [])

  const addMember = async () => {
    if (!kbId || !username.trim()) return
    setBusy(true)
    try {
      await api(`/kbs/${kbId}/members`, {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), role })
      })
      setUsername('')
      await loadMembers()
      toast('成员已更新', 'success')
    } catch (error) {
      toast(errorMessage(error, '添加成员失败'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const removeMember = async (member: Member) => {
    if (!window.confirm(`移除成员「${member.username}」？`)) return
    try {
      await api(`/kbs/${kbId}/members/${member.userId}`, { method: 'DELETE' })
      await loadMembers()
    } catch (error) {
      toast(errorMessage(error, '移除失败'), 'error')
    }
  }

  const createKey = async () => {
    if (!keyName.trim() || !scopes.length) return
    setBusy(true)
    try {
      const result = await api<{ key: string }>('/api-keys', {
        method: 'POST',
        body: JSON.stringify({ name: keyName.trim(), kbId: kbId || undefined, scopes })
      })
      setCreatedKey(result.key)
      setKeyName('')
      await loadKeys()
      toast('API Key 已创建', 'success')
    } catch (error) {
      toast(errorMessage(error, '创建失败'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const revokeKey = async (key: ApiKey) => {
    if (!window.confirm(`撤销 API Key「${key.name}」？`)) return
    try {
      await api(`/api-keys/${key.id}`, { method: 'DELETE' })
      await loadKeys()
    } catch (error) {
      toast(errorMessage(error, '撤销失败'), 'error')
    }
  }

  return (
    <>
      <section className="card">
        <div className="card-head">
          <div><h3>成员</h3><p className="muted small">owner / editor / viewer 角色控制知识库访问。</p></div>
          <Select
            value={kbId}
            options={kbs.map((kb) => ({ value: kb.id, label: kb.name }))}
            onChange={setKbId}
            ariaLabel="知识库"
          />
        </div>
        <div className="form-row">
          <label className="field grow"><span>用户名或邮箱</span><input value={username} onChange={(event) => setUsername(event.target.value)} placeholder="添加成员" /></label>
          <label className="field" style={{ width: 130 }}>
            <span>角色</span>
            <Select
              value={role}
              options={[
                { value: 'viewer', label: 'viewer' },
                { value: 'editor', label: 'editor' },
                { value: 'owner', label: 'owner' }
              ]}
              onChange={setRole}
              ariaLabel="成员角色"
            />
          </label>
          <button className="btn btn-primary" disabled={busy || !kbId} onClick={addMember}>添加</button>
        </div>
        <div className="table" style={{ marginTop: 12 }}>
          <div className="row row-head"><span>成员</span><span>邮箱</span><span>角色</span><span /></div>
          {members.map((member) => (
            <div className="row" key={member.userId}>
              <span>{member.username}</span>
              <span className="muted small">{member.email || '—'}</span>
              <span><span className="badge">{member.role}</span></span>
              <span className="row-actions"><button className="btn btn-ghost btn-danger" onClick={() => removeMember(member)}>移除</button></span>
            </div>
          ))}
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div><h3>API Key</h3><p className="muted small">Bearer 认证，只显示一次。绑定 KB 后只能访问该 KB。</p></div>
        </div>
        {createdKey ? <p className="notice" style={{ marginBottom: 12 }}>新 Key（只显示一次）：<code>{createdKey}</code></p> : null}
        <div className="form-row">
          <label className="field grow"><span>名称</span><input value={keyName} onChange={(event) => setKeyName(event.target.value)} placeholder="例如：CI 更新脚本" /></label>
          <label className="checkline"><input type="checkbox" checked={scopes.includes('kb:read')} onChange={(event) => setScopes((prev) => event.target.checked ? [...prev, 'kb:read'] : prev.filter((scope) => scope !== 'kb:read'))} /> read</label>
          <label className="checkline"><input type="checkbox" checked={scopes.includes('kb:write')} onChange={(event) => setScopes((prev) => event.target.checked ? [...prev, 'kb:write'] : prev.filter((scope) => scope !== 'kb:write'))} /> write</label>
          <label className="checkline"><input type="checkbox" checked={scopes.includes('kb:admin')} onChange={(event) => setScopes((prev) => event.target.checked ? [...prev, 'kb:admin'] : prev.filter((scope) => scope !== 'kb:admin'))} /> admin</label>
          <button className="btn btn-primary" disabled={busy} onClick={createKey}>创建</button>
        </div>
        <div className="table" style={{ marginTop: 12 }}>
          <div className="row row-head"><span>名称 / scopes</span><span>绑定 KB</span><span>最近使用</span><span /></div>
          {keys.map((key) => (
            <div className="row" key={key.id}>
              <span>{key.name}<small className="muted" style={{ display: 'block' }}>{key.scopes.join(', ')}</small></span>
              <span className="muted small">{key.kbName || '全局'}</span>
              <span className="muted small">{key.lastUsedAt ? new Date(key.lastUsedAt).toLocaleString() : '未使用'}</span>
              <span className="row-actions"><button className="btn btn-ghost btn-danger" onClick={() => revokeKey(key)}>撤销</button></span>
            </div>
          ))}
        </div>
      </section>
    </>
  )
}
