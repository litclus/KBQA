#!/usr/bin/env node
const BASE = (process.env.E2E_BASE_URL || 'http://localhost').replace(/\/$/, '')
const USERNAME = process.env.E2E_USERNAME || 'smoke121250'
const PASSWORD = process.env.E2E_PASSWORD || 'Test12345!'
const WITH_EVAL = process.env.E2E_EVAL === '1'

const jar = new Map()
let failures = 0
let checks = 0

function cookieHeader() {
  return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ')
}

function absorbCookies(response) {
  const list =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : []
  for (const item of list) {
    const pair = item.split(';')[0]
    const index = pair.indexOf('=')
    if (index > 0) jar.set(pair.slice(0, index), pair.slice(index + 1))
  }
}

async function request(path, options = {}) {
  const headers = new Headers(options.headers)
  if (options.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  if (jar.size) headers.set('cookie', cookieHeader())
  const response = await fetch(`${BASE}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined
  })
  absorbCookies(response)
  const text = await response.text()
  let body = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = null
  }
  return { status: response.status, body, text, contentType: response.headers.get('content-type') || '' }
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

function errorCode(body) {
  return body?.data?.code || body?.code || ''
}

async function main() {
  console.log(`[e2e] ${BASE}`)

  const health = await request('/api/health')
  check('health', health.status === 200 && health.body?.ok === true, `${health.status}`)

  const unauth = await request('/api/kbs')
  check('auth required code', unauth.status === 401 && errorCode(unauth.body) === 'AUTH_REQUIRED')

  const login = await request('/api/auth/login', {
    method: 'POST',
    body: { username: USERNAME, password: PASSWORD }
  })
  check('login', login.status === 200 && Boolean(login.body?.user), `${login.status}`)
  if (login.status !== 200) throw new Error('login failed; set E2E_USERNAME / E2E_PASSWORD')

  const list = await request('/api/kbs')
  check('list kbs', list.status === 200 && Array.isArray(list.body?.kbs))

  const slug = `e2e-${Date.now().toString(36)}`
  const created = await request('/api/kbs', {
    method: 'POST',
    body: { name: `E2E ${slug}`, slug }
  })
  check('create kb', created.status === 200 && Boolean(created.body?.kb?.id), `${created.status}`)
  const kbId = created.body?.kb?.id
  if (!kbId) throw new Error('kb creation failed')

  try {
    const fetched = await request(`/api/kbs/${kbId}`)
    check('get kb', fetched.status === 200 && fetched.body?.kb?.id === kbId)

    const missing = await request('/api/kbs/00000000-0000-0000-0000-000000000000')
    check('not found code', missing.status === 404 && errorCode(missing.body) === 'NOT_FOUND')

    const badLimit = await request(`/api/kbs/${kbId}/eval-runs?limit=201`)
    check(
      'pagination validation',
      badLimit.status === 400 && errorCode(badLimit.body) === 'VALIDATION_FAILED'
    )

    const evalCase = await request(`/api/kbs/${kbId}/eval-cases`, {
      method: 'POST',
      body: { question: 'E2E smoke question', expectedTitle: 'Smoke' }
    })
    check('create eval case', evalCase.status === 200 && Boolean(evalCase.body?.case?.id ?? evalCase.body?.id))

    const cases = await request(`/api/kbs/${kbId}/eval-cases?limit=10`)
    check(
      'list eval cases',
      cases.status === 200 &&
        Array.isArray(cases.body?.cases) &&
        cases.body?.pagination?.limit === 10
    )

    if (WITH_EVAL) {
      const run = await request(`/api/kbs/${kbId}/eval-runs`, {
        method: 'POST',
        body: { k: 3, settings: { rerankEnabled: false } }
      })
      check('enqueue eval', run.status === 202 && Boolean(run.body?.run?.id), `${run.status}`)
      const runId = run.body?.run?.id
      if (runId) {
        let status = 'queued'
        for (let attempt = 0; attempt < 60 && status !== 'done' && status !== 'failed'; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 1000))
          const poll = await request(`/api/kbs/${kbId}/eval-runs/${runId}`)
          status = poll.body?.run?.status ?? status
        }
        check('eval finished', status === 'done', status)
      }
    }

    const metrics = await request('/api/metrics')
    check(
      'metrics',
      metrics.status === 200 && metrics.text.includes('kbqa_up 1'),
      `${metrics.status}`
    )

    const globalSearch = await request('/api/search', {
      method: 'POST',
      body: { query: 'E2E global search', limit: 5 }
    })
    check(
      'global search',
      globalSearch.status === 200 &&
        Array.isArray(globalSearch.body?.hits) &&
        Array.isArray(globalSearch.body?.kbs),
      `${globalSearch.status}`
    )

    const alerts = await request('/api/admin/alerts')
    check('alerts', alerts.status === 200 && Array.isArray(alerts.body?.alerts))
  } finally {
    const removed = await request(`/api/kbs/${kbId}`, { method: 'DELETE' })
    check('delete kb', removed.status === 200, `${removed.status}`)
  }

  console.log(`\n[e2e] ${checks - failures}/${checks} checks passed`)
  if (failures) process.exit(1)
}

main().catch((error) => {
  console.error('[e2e] fatal:', error instanceof Error ? error.message : error)
  process.exit(1)
})
