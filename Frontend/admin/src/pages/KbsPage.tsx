import { useState } from 'react'
import { api } from '../api'
import { toast } from '../toast'
import { errorMessage, useKbs, type Kb } from '../useKbs'

export const KbsPage = () => {
  const { kbs, loading, load, setKbs } = useKbs()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)

  const create = async () => {
    if (!name.trim()) return
    setBusy(true)
    try {
      const result = await api<{ kb: Kb }>('/kbs', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), description: description.trim() || undefined })
      })
      setKbs((prev) => [result.kb, ...prev])
      setName('')
      setDescription('')
      toast('知识库已创建', 'success')
    } catch (error) {
      toast(errorMessage(error, '创建失败'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const remove = async (kb: Kb) => {
    if (!window.confirm(`删除知识库「${kb.name}」？对应 schema 和角色会一起删除。`)) return
    setBusy(true)
    try {
      await api(`/kbs/${kb.id}`, { method: 'DELETE' })
      setKbs((prev) => prev.filter((item) => item.id !== kb.id))
      toast('知识库已删除', 'success')
    } catch (error) {
      toast(errorMessage(error, '删除失败'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <section className="card">
        <div className="card-head">
          <div>
            <h3>创建知识库</h3>
            <p className="muted small">会创建独立 schema、NOLOGIN owner 角色，并授权给运行时角色。</p>
          </div>
        </div>
        <div className="form-row">
          <label className="field grow">
            <span>名称</span>
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：产品文档" />
          </label>
          <label className="field grow">
            <span>描述（可选）</span>
            <input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="这个知识库收录什么" />
          </label>
          <button className="btn btn-primary" disabled={busy} onClick={create}>
            创建
          </button>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h3>知识库</h3>
            <p className="muted small">删除时 schema、角色和成员关系会在一个事务里清理。</p>
          </div>
          <span className="badge">{kbs.length}</span>
        </div>
        {loading ? <p className="muted">加载中…</p> : null}
        <div className="table">
          <div className="row row-head">
            <span>名称</span>
            <span>Schema / 角色</span>
            <span>状态</span>
            <span />
          </div>
          {kbs.map((kb) => (
            <div className="row" key={kb.id}>
              <span>
                <strong>{kb.name}</strong>
                {kb.description ? <small className="muted" style={{ display: 'block' }}>{kb.description}</small> : null}
              </span>
              <span className="mono small">{kb.schemaName}<br />{kb.roleName}</span>
              <span><span className="badge">{kb.status}</span></span>
              <span className="row-actions">
                <button className="btn btn-ghost btn-danger" disabled={busy} onClick={() => remove(kb)}>
                  删除
                </button>
              </span>
            </div>
          ))}
          {!loading && !kbs.length ? <p className="empty">还没有知识库。</p> : null}
        </div>
      </section>
      <button className="btn btn-ghost" onClick={load} style={{ justifySelf: 'start' }}>
        刷新
      </button>
    </>
  )
}
