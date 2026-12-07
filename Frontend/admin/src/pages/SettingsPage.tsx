import { useEffect, useState } from 'react'
import { api } from '../api'
import { Select } from '../Select'
import { toast } from '../toast'
import { errorMessage, useKbs } from '../useKbs'

type Settings = {
  rerankEnabled?: boolean
  cacheEnabled?: boolean
  analysisEnabled?: boolean
  topK?: number
  model?: string
  temperature?: number
  maxTokens?: number
  systemPrompt?: string
  answerLanguage?: 'auto' | 'zh' | 'en'
}

export const SettingsPage = () => {
  const { kbs, loading } = useKbs()
  const [kbId, setKbId] = useState('')
  const [settings, setSettings] = useState<Settings>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!kbId && kbs[0]) setKbId(kbs[0].id)
  }, [kbs, kbId])

  useEffect(() => {
    const kb = kbs.find((item) => item.id === kbId)
    setSettings((kb?.settings ?? {}) as Settings)
  }, [kbId, kbs])

  const update = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    setSettings((prev) => ({ ...prev, [key]: value }))

  const save = async () => {
    if (!kbId) return
    setBusy(true)
    try {
      await api(`/kbs/${kbId}/settings`, {
        method: 'PATCH',
        body: JSON.stringify(settings)
      })
      toast('知识库配置已保存', 'success')
    } catch (error) {
      toast(errorMessage(error, '保存失败'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h3>知识库配置</h3>
          <p className="muted small">按 KB 覆盖重排、缓存、内容分析、生成参数和提示词。</p>
        </div>
        <span className="badge">{loading ? '加载中' : kbs.length}</span>
      </div>
      <div className="form-row">
        <label className="field grow">
          <span>知识库</span>
          <Select
            value={kbId}
            options={kbs.map((kb) => ({ value: kb.id, label: kb.name }))}
            onChange={setKbId}
            ariaLabel="知识库"
          />
        </label>
        <label className="checkline"><input type="checkbox" checked={settings.rerankEnabled ?? true} onChange={(event) => update('rerankEnabled', event.target.checked)} /> 重排</label>
        <label className="checkline"><input type="checkbox" checked={settings.cacheEnabled ?? true} onChange={(event) => update('cacheEnabled', event.target.checked)} /> 缓存</label>
        <label className="checkline"><input type="checkbox" checked={settings.analysisEnabled ?? true} onChange={(event) => update('analysisEnabled', event.target.checked)} /> 内容分析</label>
        <label className="field" style={{ width: 110 }}>
          <span>TopK</span>
          <input type="number" min={1} max={30} value={settings.topK ?? 6} onChange={(event) => update('topK', Number(event.target.value))} />
        </label>
      </div>
      <div className="form-row" style={{ marginTop: 12 }}>
        <label className="field grow">
          <span>生成模型</span>
          <input value={settings.model ?? ''} onChange={(event) => update('model', event.target.value)} placeholder="留空使用 COMPLETIONS_MODEL" />
        </label>
        <label className="field" style={{ width: 140 }}>
          <span>Temperature</span>
          <input type="number" min={0} max={1} step={0.1} value={settings.temperature ?? 0.2} onChange={(event) => update('temperature', Number(event.target.value))} />
        </label>
        <label className="field" style={{ width: 150 }}>
          <span>Max tokens</span>
          <input type="number" min={256} max={8192} step={128} value={settings.maxTokens ?? 1600} onChange={(event) => update('maxTokens', Number(event.target.value))} />
        </label>
        <label className="field" style={{ width: 150 }}>
          <span>回答语言</span>
          <Select
            value={settings.answerLanguage ?? 'auto'}
            options={[
              { value: 'auto', label: '自动' },
              { value: 'zh', label: '中文' },
              { value: 'en', label: 'English' }
            ]}
            onChange={(value) => update('answerLanguage', value as Settings['answerLanguage'])}
            ariaLabel="回答语言"
          />
        </label>
      </div>
      <label className="field" style={{ marginTop: 12 }}>
        <span>附加系统提示词</span>
        <textarea rows={3} value={settings.systemPrompt ?? ''} onChange={(event) => update('systemPrompt', event.target.value)} placeholder="例如：先给结论，再给步骤。" />
      </label>
      <div style={{ marginTop: 14 }}>
        <button className="btn btn-primary" disabled={busy || !kbId} onClick={save}>
          {busy ? '保存中…' : '保存'}
        </button>
      </div>
    </section>
  )
}
