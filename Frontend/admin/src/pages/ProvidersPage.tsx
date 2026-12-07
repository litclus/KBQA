import { useEffect, useState } from 'react'
import { api } from '../api'
import { toast } from '../toast'
import { errorMessage } from '../useKbs'

type Provider = {
  provider: 'completions' | 'tts'
  hasApiKey: boolean
  apiKeyMasked: string | null
  baseUrl: string
  model: string
  voice?: string
  session?: string
  source: 'database' | 'environment'
}

type Form = { apiKey: string; baseUrl: string; model: string; voice: string; session: string }

const emptyForm = (provider?: Provider): Form => ({
  apiKey: '',
  baseUrl: provider?.baseUrl ?? '',
  model: provider?.model ?? '',
  voice: provider?.voice ?? '',
  session: provider?.session ?? ''
})

export const ProvidersPage = () => {
  const [providers, setProviders] = useState<Provider[]>([])
  const [forms, setForms] = useState<Record<string, Form>>({})
  const [busy, setBusy] = useState('')

  const load = async () => {
    try {
      const result = await api<{ providers: Provider[] }>('/admin/providers')
      setProviders(result.providers)
      setForms(Object.fromEntries(result.providers.map((provider) => [provider.provider, emptyForm(provider)])))
    } catch (error) {
      toast(errorMessage(error, '加载 API 配置失败'), 'error')
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const update = (provider: string, key: keyof Form, value: string) =>
    setForms((prev) => ({ ...prev, [provider]: { ...prev[provider], [key]: value } }))

  const save = async (provider: Provider) => {
    const form = forms[provider.provider]
    if (!form) return
    setBusy(provider.provider)
    try {
      const body: Record<string, unknown> = {
        baseUrl: form.baseUrl.trim(),
        model: form.model.trim()
      }
      if (provider.provider === 'tts') body.voice = form.voice.trim()
      if (provider.provider === 'completions') body.session = form.session.trim()
      if (form.apiKey.trim()) body.apiKey = form.apiKey.trim()
      await api(`/admin/providers/${provider.provider}`, {
        method: 'PUT',
        body: JSON.stringify(body)
      })
      await load()
      toast(`${provider.provider === 'tts' ? 'TTS' : 'Completions'} 配置已保存`, 'success')
    } catch (error) {
      toast(errorMessage(error, '保存失败'), 'error')
    } finally {
      setBusy('')
    }
  }

  const clearKey = async (provider: Provider) => {
    if (!window.confirm(`清除 ${provider.provider} 的 API Key？`)) return
    try {
      await api(`/admin/providers/${provider.provider}`, {
        method: 'PUT',
        body: JSON.stringify({ apiKey: null })
      })
      await load()
      toast('API Key 已清除', 'success')
    } catch (error) {
      toast(errorMessage(error, '清除失败'), 'error')
    }
  }

  return (
    <>
      <section className="card">
        <div className="card-head">
          <div>
            <h3>API 配置</h3>
            <p className="muted small">
              后台配置优先于环境变量；API Key 加密存储，只显示掩码。留空不会覆盖已有 Key。
            </p>
          </div>
          <button className="btn btn-ghost" onClick={load}>刷新</button>
        </div>
      </section>

      {providers.map((provider) => {
        const form = forms[provider.provider] ?? emptyForm(provider)
        const tts = provider.provider === 'tts'
        return (
          <section className="card" key={provider.provider}>
            <div className="card-head">
              <div>
                <h3>{tts ? 'TTS 语音合成' : 'Completions 生成模型'}</h3>
                <p className="muted small">
                  {tts ? 'MiMo / OpenAI 兼容 TTS，返回 PCM16 24kHz。' : 'OpenAI 兼容 Chat Completions。'}
                </p>
              </div>
              <span className={`badge${provider.hasApiKey ? ' ok' : ''}`}>
                {provider.hasApiKey ? `已配置 ${provider.apiKeyMasked}` : '未配置'}
              </span>
            </div>

            <div className="form-row">
              <label className="field grow">
                <span>API Key</span>
                <input
                  type="password"
                  value={form.apiKey}
                  onChange={(event) => update(provider.provider, 'apiKey', event.target.value)}
                  placeholder={provider.hasApiKey ? '留空保持不变' : '粘贴 API Key'}
                />
              </label>
              <label className="field grow">
                <span>Base URL</span>
                <input
                  value={form.baseUrl}
                  onChange={(event) => update(provider.provider, 'baseUrl', event.target.value)}
                  placeholder="https://api.example.com/v1"
                />
              </label>
              <label className="field grow">
                <span>模型</span>
                <input
                  value={form.model}
                  onChange={(event) => update(provider.provider, 'model', event.target.value)}
                  placeholder={tts ? 'mimo-v2.5-tts' : 'deepseek-chat'}
                />
              </label>
              {tts ? (
                <label className="field" style={{ width: 150 }}>
                  <span>默认音色</span>
                  <input
                    value={form.voice}
                    onChange={(event) => update(provider.provider, 'voice', event.target.value)}
                    placeholder="冰糖"
                  />
                </label>
              ) : (
                <label className="field" style={{ width: 180 }}>
                  <span>会话 Header</span>
                  <input
                    value={form.session}
                    onChange={(event) => update(provider.provider, 'session', event.target.value)}
                    placeholder="kbqa-local"
                  />
                </label>
              )}
            </div>

            <div className="form-row" style={{ marginTop: 14 }}>
              <button className="btn btn-primary" disabled={busy === provider.provider} onClick={() => save(provider)}>
                {busy === provider.provider ? '保存中…' : '保存'}
              </button>
              {provider.hasApiKey ? (
                <button className="btn btn-ghost btn-danger" onClick={() => clearKey(provider)}>
                  清除 API Key
                </button>
              ) : null}
              <span className="muted small">来源：{provider.source === 'database' ? '后台配置' : '环境变量'}</span>
            </div>
          </section>
        )
      })}
    </>
  )
}
