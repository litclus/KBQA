#!/usr/bin/env node
import { chromium } from 'playwright'

const BASE = (process.env.UI_BASE_URL || 'http://nginx').replace(/\/$/, '')
const ADMIN = (process.env.UI_ADMIN_URL || BASE).replace(/\/$/, '')
const USERNAME = process.env.E2E_USERNAME || 'litclus'
const PASSWORD = process.env.E2E_PASSWORD || 'litclus'
const SHOT_DIR = process.env.UI_SCREENSHOT_DIR || '/tmp'

let failures = 0
let checks = 0

function check(label, condition, detail = '') {
  checks += 1
  if (condition) {
    console.log(`  ok  ${label}`)
  } else {
    failures += 1
    console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

async function main() {
  console.log(`[ui-e2e] ${BASE}`)
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.on('dialog', (dialog) => void dialog.accept())
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(error.message))

  try {
    await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
    check('login page', await page.getByText('KBQA').first().isVisible())
    await page.fill('input[autocomplete="username"]', USERNAME)
    await page.fill('input[type="password"]', PASSWORD)
    await page.click('button[type="submit"]')
    await page.waitForSelector('textarea', { timeout: 25_000 })
    check('chat composer', await page.locator('textarea').first().isVisible())
    check('kb selector', await page.getByText('知识库').first().isVisible())
    check('admin link', await page.getByText('管理后台').first().isVisible())
    check(
      'attachment button',
      await page.getByRole('button', { name: /上传|上传文件|Upload/i }).first().isVisible()
    )

    await page.goto(`${ADMIN}/admin/kbs`, { waitUntil: 'networkidle' })
    await page.waitForSelector('.topbar h1', { timeout: 25_000 })
    check('admin title', (await page.locator('.topbar h1').textContent())?.includes('知识库'))
    check('admin sidebar', await page.getByText('系统与告警').first().isVisible())

    const name = `UI E2E ${Date.now().toString(36)}`
    await page.locator('input[placeholder="例如：产品文档"]').fill(name)
    await page.getByRole('button', { name: '创建', exact: true }).click()
    await page.getByText('知识库已创建').waitFor({ timeout: 10_000 })
    check('create kb via UI', true)

    const row = page.locator('.row', { hasText: name }).first()
    await row.getByRole('button', { name: '删除', exact: true }).click()
    await page.getByText('知识库已删除').waitFor({ timeout: 10_000 })
    check('delete kb via UI', true)

    await page.goto(`${ADMIN}/admin/system`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(1000)
    check('system status', await page.getByText('系统状态').first().isVisible())
    check('alerts', await page.getByText('告警').first().isVisible())

    await page.goto(`${ADMIN}/admin/graph`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(1000)
    check('knowledge graph page', await page.getByText('知识图谱 / 关系网络').first().isVisible())
    check('knowledge graph controls', await page.getByText('显示实体').first().isVisible())

    check('no page errors', pageErrors.length === 0, pageErrors.join('; '))
  } catch (error) {
    failures += 1
    console.error('[ui-e2e] fatal:', error instanceof Error ? error.message : error)
    await page.screenshot({ path: `${SHOT_DIR}/kbqa-ui-failure.png`, fullPage: true }).catch(() => undefined)
    console.error(`[ui-e2e] screenshot: ${SHOT_DIR}/kbqa-ui-failure.png`)
  } finally {
    await browser.close()
  }

  console.log(`\n[ui-e2e] ${checks - failures}/${checks} checks passed`)
  if (failures) process.exit(1)
}

main().catch((error) => {
  console.error('[ui-e2e] fatal:', error instanceof Error ? error.message : error)
  process.exit(1)
})
