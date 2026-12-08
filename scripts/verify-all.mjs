#!/usr/bin/env node
/**
 * End-to-end verification for the KBQA API. Creates a temporary knowledge base
 * and removes it at the end. Requires the dev stack on 127.0.0.1:8080.
 */
import { readFileSync } from 'node:fs'

const BASE = (process.env.E2E_BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '')
const USERNAME = process.env.E2E_USERNAME || 'litclus'
const PASSWORD = process.env.E2E_PASSWORD || 'litclus'
const jar = new Map()
let failures = 0
let checks = 0

function cookieHeader() {
  return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ')
}

function absorb(response) {
  for (const item of response.headers.getSetCookie?.() ?? []) {
    const pair = item.split(';')[0]
    const index = pair.indexOf('=')
    if (index > 0) jar.set(pair.slice(0, index), pair.slice(index + 1))
  }
}

async function call(path, options = {}) {
  const headers = new Headers(options.headers)
  if (options.body !== undefined && !(options.body instanceof FormData) && !headers.has('content-type')) {
    headers.set('content-type', 'application/json')
  }
  if (jar.size) headers.set('cookie', cookieHeader())
  headers.set('origin', BASE)
  const response = await fetch(`${BASE}${path}`, {
    method: options.method || 'GET',
    headers,
    body:
      options.body === undefined
        ? undefined
        : options.body instanceof FormData
          ? options.body
          : JSON.stringify(options.body),
    signal: options.signal
  })
  absorb(response)
  const contentType = response.headers.get('content-type') || ''
  const body = options.binary
    ? Buffer.from(await response.arrayBuffer())
    : contentType.includes('application/json')
      ? await response.json().catch(() => null)
      : await response.text()
  return { status: response.status, body, headers: response.headers }
}

function check(label, condition, detail = '') {
  checks += 1
  if (condition) {
    console.log(`  ok  ${label}`)
  } else {
    failures += 1
    console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

const errorCode = (body) => body?.data?.code || body?.error?.code || body?.code || ''

async function sse(path, body, timeout = 240_000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  const response = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'text/event-stream',
      origin: BASE,
      ...(jar.size ? { cookie: cookieHeader() } : {})
    },
    body: JSON.stringify(body),
    signal: controller.signal
  }).finally(() => clearTimeout(timer))
  absorb(response)
  const text = await response.text()
  return { status: response.status, text }
}

async function main() {
  console.log(`[verify-all] ${BASE}`)

  const health = await call('/api/health')
  check('health', health.status === 200 && health.body?.ok === true, `${health.status}`)

  const unauth = await call('/api/kbs')
  check('auth required', unauth.status === 401 && errorCode(unauth.body) === 'AUTH_REQUIRED')

  const captcha = await call('/api/auth/captcha')
  check('captcha', captcha.status === 200 && typeof captcha.body?.id === 'string')

  const login = await call('/api/auth/login', {
    method: 'POST',
    body: { username: USERNAME, password: PASSWORD }
  })
  check('login', login.status === 200 && login.body?.user?.username === USERNAME, `${login.status}`)

  const me = await call('/api/auth/me')
  check('auth me', me.status === 200 && me.body?.user?.role === 'admin')
  const refresh = await call('/api/auth/refresh', { method: 'POST' })
  check('auth refresh', refresh.status === 200 && refresh.body?.user?.username === USERNAME)

  const kbs = await call('/api/kbs')
  check('list kbs', kbs.status === 200 && Array.isArray(kbs.body?.kbs))

  const models = await call('/api/models')
  check('models', models.status === 200 && models.body?.data?.[0]?.id === 'kbqa')
  const metrics = await call('/api/metrics')
  check('metrics', metrics.status === 200 && String(metrics.body).includes('kbqa_up'))
  const providers = await call('/api/admin/providers')
  check('admin providers', providers.status === 200 && Array.isArray(providers.body?.providers))
  const system = await call('/api/admin/system')
  check('admin system', system.status === 200 && system.body?.health !== undefined)
  const alerts = await call('/api/admin/alerts')
  check('admin alerts', alerts.status === 200)
  const audit = await call('/api/admin/audit?limit=5')
  check('admin audit', audit.status === 200 && Array.isArray(audit.body?.logs))
  const history = await call('/api/admin/metrics/history?hours=24&limit=10')
  check('admin metrics history', history.status === 200 && Array.isArray(history.body?.samples))

  const created = await call('/api/kbs', {
    method: 'POST',
    body: { name: `Verify ${Date.now().toString(36)}`, description: 'API verification' }
  })
  const kbId = created.body?.kb?.id
  check('create kb', created.status === 200 && !!kbId, `${created.status}`)
  if (!kbId) throw new Error('cannot continue without KB')

  try {
    const kb = await call(`/api/kbs/${kbId}`)
    check('get kb', kb.status === 200 && kb.body?.kb?.id === kbId)

    const settings = await call(`/api/kbs/${kbId}/settings`, {
      method: 'PATCH',
      body: { topK: 6, temperature: 0.2 }
    })
    check('update kb settings', settings.status === 200 && settings.body?.kb?.id === kbId)

    const documents = await call(`/api/kbs/${kbId}/documents?limit=10`)
    check('kb documents', documents.status === 200 && Array.isArray(documents.body?.documents))
    const members = await call(`/api/kbs/${kbId}/members`)
    check('kb members', members.status === 200 && Array.isArray(members.body?.members))

    const search = await call(`/api/kbs/${kbId}/search`, {
      method: 'POST',
      body: { query: '测试' }
    })
    check('kb search', search.status === 200 && Array.isArray(search.body?.hits))
    const globalSearch = await call('/api/search', {
      method: 'POST',
      body: { query: '测试', kbIds: [kbId], limit: 5 }
    })
    check('global search', globalSearch.status === 200 && Array.isArray(globalSearch.body?.hits))

    const graph = await call(`/api/kbs/${kbId}/graph?docs=10&sections=20&entities=20`)
    check('knowledge graph', graph.status === 200 && Array.isArray(graph.body?.nodes))

    const session = await call(`/api/kbs/${kbId}/sessions`, {
      method: 'POST',
      body: { title: 'Verify session' }
    })
    const sessionId = session.body?.session?.id
    check('create session', session.status === 200 && !!sessionId)
    const sessionList = await call(`/api/kbs/${kbId}/sessions`)
    check('list sessions', sessionList.status === 200 && Array.isArray(sessionList.body?.sessions))
    const sessionGet = await call(`/api/kbs/${kbId}/sessions/${sessionId}`)
    check('get session', sessionGet.status === 200 && Array.isArray(sessionGet.body?.messages))
    const sessionPatch = await call(`/api/kbs/${kbId}/sessions/${sessionId}`, {
      method: 'PATCH',
      body: { title: 'Verify session renamed' }
    })
    check('rename session', sessionPatch.status === 200 && sessionPatch.body?.session?.title === 'Verify session renamed')

    const chat = await sse(`/api/kbs/${kbId}/chat`, {
      message: '你好',
      sessionId
    })
    check(
      'chat SSE',
      chat.status === 200 && chat.text.includes('"type":"done"') && chat.text.includes('"type":"token"'),
      chat.text.slice(0, 160)
    )

    const anthropic = await sse('/api/anthropic/v1/messages', {
      messages: [{ role: 'user', content: '你好' }]
    })
    check(
      'anthropic SSE',
      anthropic.status === 200 && anthropic.text.includes('message_stop'),
      anthropic.text.slice(0, 160)
    )

    const docx = readFileSync('logs/test-attachment.docx')
    const form = new FormData()
    form.append(
      'file',
      new Blob([docx], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }),
      'verify.docx'
    )
    form.append('purpose', 'rich_layout_recognition')
    const upload = await call('/api/anthropic/v1/files', {
      method: 'POST',
      body: form,
      headers: { 'x-kbqa-kb': kbId }
    })
    check('upload docx', upload.status === 200 && upload.body?.status === 'parsed')
    const fileId = upload.body?.id
    const file = await call(`/api/anthropic/v1/files/${fileId}`)
    check('get attachment', file.status === 200 && file.body?.id === fileId)
    const deletedFile = await call(`/api/anthropic/v1/files/${fileId}`, { method: 'DELETE' })
    check('delete attachment', deletedFile.status === 200)

    const tts = await call('/api/speech/tts', {
      method: 'POST',
      body: { text: '功能验证' },
      binary: true
    })
    check('tts', tts.status === 200 && tts.body.length > 1000, `${tts.status} ${tts.body.length}`)

    const target = await call(`/api/kbs/${kbId}/crawl-targets`, {
      method: 'POST',
      body: {
        name: 'Verify target',
        recipe: {
          seedUrls: ['http://kbqa-fixture/'],
          maxPages: 1,
          maxDepth: 1,
          delayMs: 0,
          waitUntil: 'domcontentloaded'
        }
      }
    })
    const targetId = target.body?.target?.id
    check('create crawl target', target.status === 200 && !!targetId)
    const targets = await call(`/api/kbs/${kbId}/crawl-targets?limit=10`)
    check('list crawl targets', targets.status === 200 && Array.isArray(targets.body?.targets))
    const job = await call(`/api/kbs/${kbId}/crawl-jobs`, {
      method: 'POST',
      body: { targetId }
    })
    const jobId = job.body?.job?.id
    check('create crawl job', job.status === 200 && !!jobId)
    if (jobId) {
      const cancelled = await call(`/api/crawl/jobs/${jobId}/cancel`, { method: 'POST' })
      check('cancel crawl job', cancelled.status === 200)
      const jobs = await call(`/api/kbs/${kbId}/crawl-jobs?limit=10`)
      check('list crawl jobs', jobs.status === 200 && Array.isArray(jobs.body?.jobs))
    }

    const evalCase = await call(`/api/kbs/${kbId}/eval-cases`, {
      method: 'POST',
      body: { question: '测试问题', expectedUrl: 'http://kbqa-fixture/' }
    })
    const caseId = evalCase.body?.case?.id ?? evalCase.body?.evalCase?.id
    check('create eval case', evalCase.status === 200 && !!caseId, `${evalCase.status}`)
    const cases = await call(`/api/kbs/${kbId}/eval-cases?limit=10`)
    check('list eval cases', cases.status === 200 && Array.isArray(cases.body?.cases))
    const run = await call(`/api/kbs/${kbId}/eval-runs`, {
      method: 'POST',
      body: { k: 5 }
    })
    check('create eval run', run.status === 202 && !!run.body?.run?.id, `${run.status}`)
    const runs = await call(`/api/kbs/${kbId}/eval-runs?limit=10`)
    check('list eval runs', runs.status === 200 && Array.isArray(runs.body?.runs))
    const recommendation = await call(`/api/kbs/${kbId}/eval-runs/recommendation`)
    check('eval recommendation', recommendation.status === 200)

    const apiKey = await call('/api/api-keys', {
      method: 'POST',
      body: { name: 'verify-key', kbId, scopes: ['kb:read'] }
    })
    const token = apiKey.body?.key
    const keyId = apiKey.body?.record?.id
    check('create api key', apiKey.status === 200 && !!token && !!keyId)
    if (token) {
      const bearer = await fetch(`${BASE}/api/kbs`, {
        headers: { authorization: `Bearer ${token}`, origin: BASE }
      })
      check('api key auth', bearer.status === 200)
    }
    if (keyId) {
      const revoked = await call(`/api/api-keys/${keyId}`, { method: 'DELETE' })
      check('revoke api key', revoked.status === 200)
    }

    const deleteSession = await call(`/api/kbs/${kbId}/sessions/${sessionId}`, { method: 'DELETE' })
    check('delete session', deleteSession.status === 200)

    const liveKb = kbs.body.kbs.find((item) => item.id !== kbId)?.id
    if (liveKb) {
      const liveGraph = await call(`/api/kbs/${liveKb}/graph?docs=20&sections=40&entities=40`)
      check('live graph', liveGraph.status === 200 && liveGraph.body?.nodes?.length > 0)
    }

    const modelQuestion = `请用两句话解释 Fixture 首页与登录页的差别（${Date.now().toString(36)}）。`
    const started = Date.now()
    const reply = await sse(
      '/api/anthropic/v1/messages',
      { messages: [{ role: 'user', content: modelQuestion }] },
      240_000
    )
    const elapsed = Math.round((Date.now() - started) / 1000)
    check(
      'model reply',
      reply.status === 200 &&
        reply.text.includes('"type":"text_delta"') &&
        reply.text.includes('message_stop') &&
        !reply.text.includes('"error"'),
      `${elapsed}s ${reply.text.slice(0, 120)}`
    )
    console.log(`  model reply latency: ${elapsed}s`)
  } finally {
    const removed = await call(`/api/kbs/${kbId}`, { method: 'DELETE' }).catch(() => null)
    check('delete kb', removed?.status === 200)
  }

  console.log(`\n[verify-all] ${checks - failures}/${checks} checks passed`)
  if (failures) process.exit(1)
}

main().catch((error) => {
  console.error('[verify-all] fatal:', error instanceof Error ? error.stack : error)
  process.exit(1)
})
