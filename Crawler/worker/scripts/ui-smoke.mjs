#!/usr/bin/env node
import { chromium } from 'playwright'

const BASE = (process.env.UI_BASE_URL || 'http://nginx').replace(/\/$/, '')
const USERNAME = process.env.E2E_USERNAME || 'smoke121250'
const PASSWORD = process.env.E2E_PASSWORD || 'Test12345!'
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

  try {
    await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
    check('login page', await page.locator('h1', { hasText: 'KBQA' }).isVisible())

    await page.fill('input[autocomplete="username"]', USERNAME)
    await page.fill('input[type="password"]', PASSWORD)
    await page.click('button[type="submit"]')
    await page.waitForURL('**/chat', { timeout: 20_000 })
    check('login redirects to chat', page.url().includes('/chat'))

    await page.goto(`${BASE}/admin`, { waitUntil: 'networkidle' })
    check('admin page', await page.getByText('系统与知识库').isVisible())

    for (const text of ['系统状态', '告警', '指标趋势', '知识库配置', 'API Key']) {
      check(`card: ${text}`, await page.getByText(text, { exact: false }).first().isVisible())
    }
    check('cross-kb search toggle', await page.getByText('跨全部知识库').first().isVisible())

    const name = `UI E2E ${Date.now().toString(36)}`
    const createCard = page.locator('.card', { hasText: '创建知识库' }).first()
    await createCard.locator('input[placeholder="例如：产品文档"]').fill(name)
    await createCard.getByRole('button', { name: '创建', exact: true }).click()
    await page.getByText('知识库已创建').waitFor({ timeout: 10_000 })
    check('create kb via UI', true)

    const row = page.locator('.table-row', { hasText: name }).first()
    await row.getByRole('button', { name: '删除', exact: true }).click()
    await page.getByText('知识库已删除').waitFor({ timeout: 10_000 })
    check('delete kb via UI', true)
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
