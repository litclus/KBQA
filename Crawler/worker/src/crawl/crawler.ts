import { createHash, randomUUID } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { mkdir, writeFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { extname, join } from 'node:path'
import { JSDOM } from 'jsdom'
import { Readability } from '@mozilla/readability'
import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'
import robotsParser from 'robots-parser'
import {
  chromium,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Locator,
  type Page
} from 'playwright'
import {
  crawlRecipeSchema,
  type AuthField,
  type CrawlInput,
  type CrawlRecipe,
  type DocCandidate
} from '@kbqa/shared'
import { ARTIFACTS_DIR, CRAWL_USER_AGENT, intEnv } from '../shared/env'
import { enqueueIngest, EventBus } from '../shared/events'
import { InputReader, sleep } from './input'
import { insertPage, loadCrawlState, loadJob, pool, saveCrawlState, setJobStatus } from '../shared/db'
import { decryptState, encryptState } from '../shared/state'

class CancelledError extends Error {
  constructor() {
    super('crawl cancelled')
  }
}

interface JobStats {
  pages: number
  documents: number
  errors: number
  startedAt?: string
  finishedAt?: string
}

interface AuthDetection {
  fields: AuthField[]
  captcha?: Locator
}

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-'
})
turndown.use(gfm)

function canonicalize(raw: string): string | null {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    url.hash = ''
    return url.toString()
  } catch {
    return null
  }
}

function safeRegex(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern, 'i')
  } catch {
    return null
  }
}

function artifactUrl(relative: string): string {
  return `/api/crawl/artifacts/${relative}`
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function isPrivateAddress(address: string): boolean {
  if (!isIP(address)) return false
  if (address.includes(':')) {
    const normalized = address.toLowerCase()
    if (normalized === '::1' || normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) {
      return true
    }
    if (normalized.startsWith('::ffff:')) return isPrivateAddress(normalized.slice(7))
    return false
  }
  const octets = address.split('.').map(Number)
  const [a, b] = octets
  if (a === undefined || b === undefined) return true
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  )
}

async function assertSafeUrl(
  url: string,
  allowedHosts: Set<string>,
  allowPrivateNetwork = false
): Promise<void> {
  const parsed = new URL(url)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`unsupported protocol: ${parsed.protocol}`)
  }
  if (!allowedHosts.has(parsed.host)) {
    throw new Error(`host not allowed: ${parsed.host}`)
  }
  if (allowPrivateNetwork) return
  const addresses = await lookup(parsed.hostname, { all: true, verbatim: true }).catch(() => [])
  if (!addresses.length) throw new Error(`cannot resolve host: ${parsed.hostname}`)
  if (addresses.some((item) => isPrivateAddress(item.address))) {
    throw new Error(`private address blocked: ${parsed.hostname}`)
  }
}

async function saveArtifact(relative: string, data: Buffer | string): Promise<string> {
  const full = join(ARTIFACTS_DIR, relative)
  await mkdir(join(full, '..'), { recursive: true })
  await writeFile(full, data)
  return relative
}

function toAuthFields(domFields: Array<{ name: string; label: string; type: string; selector: string }>): AuthField[] {
  return domFields.map((field) => ({
    name: field.name,
    label: field.label,
    type: field.type as AuthField['type'],
    selector: field.selector,
    placeholder: undefined
  }))
}

async function detectAuth(page: Page): Promise<AuthDetection | null> {
  const password = page.locator('input[type="password"]:visible')
  if ((await password.count()) === 0) return null

  const rawFields = await page.evaluate(() => {
    const inputs = Array.from(document.querySelectorAll('input'))
    return inputs
      .filter((element) => {
        const input = element as HTMLInputElement
        if (input.type === 'hidden' || input.disabled) return false
        const rect = input.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0
      })
      .map((element, index) => {
        const input = element as HTMLInputElement
        const name = input.name || input.id || `field-${index}`
        const hint = `${input.name} ${input.id} ${input.className}`.toLowerCase()
        const label =
          input.getAttribute('aria-label') ||
          input.placeholder ||
          (document.querySelector(`label[for="${input.id}"]`)?.textContent ?? '').trim() ||
          name
        const type =
          input.type === 'password'
            ? 'password'
            : hint.includes('captcha') || hint.includes('验证码')
              ? 'captcha'
              : 'text'
        return { name, label, type, selector: `input >> nth=${index}` }
      })
  })

  let captcha: Locator | undefined
  const captchaImage = page
    .locator('img[src*="captcha" i], img[id*="captcha" i], img[class*="captcha" i]')
    .first()
  if ((await captchaImage.count()) > 0) captcha = captchaImage

  return { fields: toAuthFields(rawFields), captcha }
}

async function waitForInput(
  input: InputReader,
  match: (value: CrawlInput) => boolean,
  timeoutMs = 300_000
): Promise<CrawlInput> {
  const value = await input.next(match, timeoutMs)
  if (!value) throw new Error('等待用户输入超时')
  if (value.type === 'job.cancel') throw new CancelledError()
  return value
}

async function handleAuth(
  page: Page,
  jobId: string,
  bus: EventBus,
  input: InputReader
): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const detection = await detectAuth(page)
    if (!detection) {
      await bus.emit({ type: 'auth.result', ok: true, message: '登录状态已就绪' })
      return
    }

    const pageId = randomUUID()
    const screenshot = artifactUrl(
      await saveArtifact(`${jobId}/auth-${pageId}.jpg`, await page.screenshot({ type: 'jpeg', quality: 65 }))
    )
    let captchaUrl: string | undefined
    if (detection.captcha) {
      try {
        captchaUrl = artifactUrl(
          await saveArtifact(
            `${jobId}/captcha-${pageId}.png`,
            await detection.captcha.screenshot({ type: 'png' })
          )
        )
      } catch {
        captchaUrl = undefined
      }
    }

    await setJobStatus(jobId, 'waiting_input')
    await bus.emit({
      type: 'auth.required',
      pageId,
      url: page.url(),
      screenshot,
      captcha: captchaUrl,
      fields: detection.fields
    })

    const response = await waitForInput(
      input,
      (value) => value.type === 'auth.submit' || value.type === 'auth.click'
    )
    await setJobStatus(jobId, 'running')

    if (response.type === 'auth.click') {
      await page.mouse.click(response.x, response.y)
    } else if (response.type === 'auth.submit') {
      for (const field of detection.fields) {
        const value = response.values[field.name]
        if (value === undefined || value === '') continue
        try {
          await page.locator(field.selector).fill(value)
        } catch {
          // Some sites use custom widgets; the user can still use click mode.
        }
      }
      const submit = page
        .locator(
          'button[type="submit"], input[type="submit"], button:has-text("登录"), button:has-text("Sign in"), button:has-text("Log in")'
        )
        .first()
      if ((await submit.count()) > 0) {
        await submit.click().catch(() => page.keyboard.press('Enter'))
      } else {
        await page.keyboard.press('Enter')
      }
    }

    await page.waitForLoadState('domcontentloaded').catch(() => undefined)
    await page.waitForTimeout(1200)
    const stillLogin = await detectAuth(page)
    await bus.emit({
      type: 'auth.result',
      ok: !stillLogin,
      message: stillLogin ? `登录未通过，第 ${attempt + 1} 次重试` : '登录成功'
    })
    if (!stillLogin) return
  }

  throw new Error('登录失败：连续 3 次未通过')
}

async function extractPage(page: Page, url: string): Promise<{ title: string; markdown: string; html: string }> {
  const html = await page.content()
  const dom = new JSDOM(html, { url })
  const article = new Readability(dom.window.document).parse()
  const contentHtml = article?.content ?? dom.window.document.body?.innerHTML ?? ''
  const markdown = turndown.turndown(contentHtml).trim()
  return {
    title: article?.title || (await page.title()) || url,
    markdown,
    html: contentHtml
  }
}

async function documentCandidates(
  context: BrowserContext,
  page: Page,
  recipe: CrawlRecipe,
  allowedHosts: Set<string>
): Promise<DocCandidate[]> {
  const extensions = new Set(recipe.documentPolicy.extensions.map((value) => value.toLowerCase()))
  const anchors = await page.$$eval('a[href]', (items) =>
    items.map((anchor) => ({
      href: (anchor as HTMLAnchorElement).href,
      text: (anchor.textContent ?? '').trim()
    }))
  )
  const seen = new Set<string>()
  const candidates: DocCandidate[] = []

  for (const anchor of anchors) {
    const url = canonicalize(anchor.href)
    if (!url || seen.has(url)) continue
    if (!allowedHosts.has(new URL(url).host)) continue
    const pathname = new URL(url).pathname.toLowerCase()
    const extension = extname(pathname)
    if (!extensions.has(extension)) continue
    seen.add(url)
    try {
      await assertSafeUrl(url, allowedHosts, recipe.allowPrivateNetwork)
    } catch {
      continue
    }

    const candidate: DocCandidate = {
      id: url,
      url,
      title: anchor.text || pathname.split('/').pop() || url,
      type: extension.slice(1),
      selected: false
    }
    try {
      const head = await context.request.head(url, { timeout: 10_000 })
      const length = Number(head.headers()['content-length'] ?? 0)
      if (length > 0) candidate.sizeBytes = length
      if (length > recipe.documentPolicy.maxFileSizeMB * 1024 * 1024) continue
      const contentType = head.headers()['content-type']
      if (contentType && !/pdf|octet-stream|msword|officedocument|text\/plain|markdown/i.test(contentType)) {
        continue
      }
    } catch {
      // Keep the candidate; the download step will fail visibly if it is invalid.
    }
    candidates.push(candidate)
  }

  return candidates
}

async function downloadDocuments(
  context: BrowserContext,
  job: { id: string; kb_id: string },
  bus: EventBus,
  redis: import('ioredis').Redis,
  candidates: DocCandidate[],
  selectedIds: Set<string>,
  recipe: CrawlRecipe,
  allowedHosts: Set<string>
): Promise<number> {
  let downloaded = 0
  for (const candidate of candidates) {
    if (!selectedIds.has(candidate.id)) continue
    try {
      await assertSafeUrl(candidate.url, allowedHosts, recipe.allowPrivateNetwork)
      const response = await context.request.get(candidate.url, { timeout: 60_000 })
      if (!response.ok()) throw new Error(`HTTP ${response.status()}`)
      await assertSafeUrl(response.url(), allowedHosts, recipe.allowPrivateNetwork)
      const body = await response.body()
      if (body.length > recipe.documentPolicy.maxFileSizeMB * 1024 * 1024) {
        throw new Error('document exceeds maxFileSizeMB')
      }
      const extension = extname(new URL(candidate.url).pathname) || `.${candidate.type}`
      const pageId = randomUUID()
      const relative = `${job.id}/docs/${sha256(candidate.url).slice(0, 20)}${extension}`
      await saveArtifact(relative, body)
      await insertPage({
        id: pageId,
        jobId: job.id,
        kbId: job.kb_id,
        url: candidate.url,
        title: candidate.title,
        status: 'document',
        contentType: response.headers()['content-type'] ?? 'application/octet-stream',
        filePath: relative,
        metadata: { kind: 'document', type: candidate.type, sizeBytes: body.length }
      })
      await enqueueIngest(redis, { pageId, jobId: job.id, kbId: job.kb_id })
      await bus.emit({
        type: 'log',
        level: 'info',
        message: `已下载文档：${candidate.title ?? candidate.url}`
      })
      downloaded += 1
    } catch (error) {
      await bus.emit({
        type: 'log',
        level: 'warn',
        message: `文档下载失败 ${candidate.url}: ${error instanceof Error ? error.message : error}`
      })
    }
  }
  return downloaded
}

export async function runCrawl(jobId: string, redis: import('ioredis').Redis): Promise<void> {
  const job = await loadJob(jobId)
  const recipe = crawlRecipeSchema.parse(job.recipe)
  const bus = new EventBus(redis, jobId)
  const input = new InputReader(redis, jobId)
  const stats: JobStats = { pages: 0, documents: 0, errors: 0, startedAt: new Date().toISOString() }
  let cancelled = false
  let browser: Browser | null = null
  let context: BrowserContext | null = null

  const updateStats = async () => {
    await setJobStatus(jobId, 'running', { stats })
    await bus.emit({
      type: 'job.progress',
      done: stats.pages,
      queued: 0
    })
  }

  await setJobStatus(jobId, 'running', { stats, started: true })
  await bus.emit({ type: 'job.started', seedUrls: recipe.seedUrls })

  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage']
    })
    let storageState: unknown = undefined
    if (recipe.auth.mode === 'storageState' && job.target_id) {
      const saved = await loadCrawlState(job.target_id)
      if (saved) {
        try {
          storageState = decryptState(saved.encrypted)
        } catch (error) {
          console.warn('[crawler] cannot decrypt storageState; falling back to interactive login', error)
        }
      }
    }

    context = await browser.newContext({
      userAgent: recipe.userAgent || CRAWL_USER_AGENT,
      viewport: { width: 1366, height: 900 },
      ignoreHTTPSErrors: recipe.allowInvalidTls,
      storageState: storageState as BrowserContextOptions['storageState']
    })
    const page = await context.newPage()

    const seedHosts = new Set(recipe.seedUrls.map((value) => new URL(value).host))
    const allowedHosts = new Set(recipe.allowedHosts.length ? recipe.allowedHosts : [...seedHosts])
    const includes = recipe.includePatterns.map(safeRegex).filter((value): value is RegExp => Boolean(value))
    const excludes = recipe.excludePatterns.map(safeRegex).filter((value): value is RegExp => Boolean(value))
    const robotsCache = new Map<string, ReturnType<typeof robotsParser>>()

    // Re-check every top-level navigation, including redirects. Subresources
    // (CDN assets, fonts) are allowed because the browser must render the page.
    await context.route('**/*', async (route) => {
      if (!route.request().isNavigationRequest()) {
        await route.continue()
        return
      }
      try {
        await assertSafeUrl(route.request().url(), allowedHosts, recipe.allowPrivateNetwork)
        await route.continue()
      } catch {
        await route.abort()
      }
    })

    const canVisit = (url: string): boolean => {
      const parsed = new URL(url)
      if (!allowedHosts.has(parsed.host)) return false
      if (excludes.some((pattern) => pattern.test(url))) return false
      if (includes.length && !includes.some((pattern) => pattern.test(url))) return false
      return true
    }

    const robotsFor = async (url: string): Promise<ReturnType<typeof robotsParser> | null> => {
      const origin = new URL(url).origin
      if (robotsCache.has(origin)) return robotsCache.get(origin)!
      try {
        const response = await context!.request.get(`${origin}/robots.txt`, { timeout: 8_000 })
        if (!response.ok()) return null
        const robots = robotsParser(`${origin}/robots.txt`, await response.text())
        robotsCache.set(origin, robots)
        return robots
      } catch {
        return null
      }
    }

    const queue: Array<{ url: string; depth: number }> = recipe.seedUrls
      .map(canonicalize)
      .filter((value): value is string => Boolean(value))
      .map((url) => ({ url, depth: 0 }))
    const visited = new Set<string>()

    while (queue.length && stats.pages < recipe.maxPages) {
      const current = queue.shift()!
      if (visited.has(current.url)) continue
      visited.add(current.url)

      const jobState = await pool.query<{ status: string }>(
        `SELECT status FROM crawl_jobs WHERE id = $1`,
        [jobId]
      )
      if (jobState.rows[0]?.status === 'cancelling') {
        cancelled = true
        break
      }

      const robots = await robotsFor(current.url)
      if (robots && robots.isAllowed(current.url, CRAWL_USER_AGENT) === false) {
        await bus.emit({ type: 'log', level: 'info', message: `robots.txt 不允许：${current.url}` })
        continue
      }

      const pageId = randomUUID()
      await bus.emit({
        type: 'job.progress',
        done: stats.pages,
        queued: queue.length,
        currentUrl: current.url
      })

      try {
        await assertSafeUrl(current.url, allowedHosts, recipe.allowPrivateNetwork)
        const response = await page.goto(current.url, {
          waitUntil: recipe.waitUntil,
          timeout: 45_000
        })
        if (recipe.waitForSelector) {
          await page.waitForSelector(recipe.waitForSelector, { timeout: 15_000 }).catch(() => undefined)
        }
        if (recipe.scroll) {
          await page.evaluate(async () => {
            for (let index = 0; index < 4; index += 1) {
              window.scrollBy(0, window.innerHeight)
              await new Promise((resolve) => setTimeout(resolve, 250))
            }
            window.scrollTo(0, 0)
          })
        }

        if (await detectAuth(page)) {
          if (recipe.auth.mode === 'none') {
            throw new Error('页面需要登录，但 recipe.auth.mode 为 none')
          }
          await bus.emit({ type: 'job.paused', reason: '等待登录' })
          await handleAuth(page, jobId, bus, input)
          if (recipe.auth.mode === 'storageState' && job.target_id) {
            try {
              const state = await page.context().storageState()
              await saveCrawlState(job.target_id, encryptState(state), intEnv('STATE_TTL_DAYS', 7))
              await bus.emit({ type: 'log', level: 'info', message: '登录状态已加密保存' })
            } catch (error) {
              await bus.emit({
                type: 'log',
                level: 'warn',
                message: `登录状态保存失败：${error instanceof Error ? error.message : error}`
              })
            }
          }
        }

        const screenshot = artifactUrl(
          await saveArtifact(
            `${jobId}/${pageId}.jpg`,
            await page.screenshot({ type: 'jpeg', quality: 62 })
          )
        )
        await bus.emit({
          type: 'page.navigated',
          pageId,
          url: page.url(),
          title: await page.title(),
          screenshot
        })

        const extracted = await extractPage(page, page.url())
        const htmlPath = await saveArtifact(`${jobId}/${pageId}.html`, extracted.html)
        const markdownPath = await saveArtifact(`${jobId}/${pageId}.md`, extracted.markdown)
        const contentHash = sha256(extracted.markdown)

        await insertPage({
          id: pageId,
          jobId,
          kbId: job.kb_id,
          url: current.url,
          finalUrl: page.url(),
          title: extracted.title,
          status: 'fetched',
          contentHash,
          htmlPath,
          markdownPath,
          screenshotPath: `${jobId}/${pageId}.jpg`,
          metadata: { status: response?.status() ?? null, depth: current.depth }
        })
        await enqueueIngest(redis, { pageId, jobId, kbId: job.kb_id })

        const candidates = recipe.documentPolicy.discover
          ? await documentCandidates(context, page, recipe, allowedHosts)
          : []
        if (candidates.length) {
          await bus.emit({
            type: 'docs.found',
            pageId,
            url: page.url(),
            docs: candidates
          })
          let selected = new Set<string>()
          if (recipe.documentPolicy.confirm) {
            await setJobStatus(jobId, 'waiting_input')
            const decision = await input.next(
              (value) => value.type === 'docs.select',
              300_000
            )
            await setJobStatus(jobId, 'running')
            if (decision?.type === 'job.cancel') {
              throw new CancelledError()
            }
            if (decision?.type === 'docs.select') {
              selected = new Set(decision.ids)
            } else if (recipe.documentPolicy.autoInclude) {
              selected = new Set(candidates.map((candidate) => candidate.id))
            }
          } else if (recipe.documentPolicy.autoInclude) {
            selected = new Set(candidates.map((candidate) => candidate.id))
          }
          stats.documents += await downloadDocuments(
            context,
            job,
            bus,
            redis,
            candidates,
            selected,
            recipe,
            allowedHosts
          )
        }

        const anchors = await page.$$eval('a[href]', (items) =>
          items.map((anchor) => (anchor as HTMLAnchorElement).href)
        )
        const documentExtensions = new Set(
          recipe.documentPolicy.extensions.map((value) => value.toLowerCase())
        )
        for (const anchor of anchors) {
          const next = canonicalize(anchor)
          if (!next || visited.has(next) || !canVisit(next)) continue
          if (documentExtensions.has(extname(new URL(next).pathname).toLowerCase())) continue
          if (current.depth + 1 > recipe.maxDepth) continue
          queue.push({ url: next, depth: current.depth + 1 })
        }

        stats.pages += 1
        await updateStats()
        await bus.emit({
          type: 'page.extracted',
          pageId,
          url: current.url,
          title: extracted.title,
          chars: extracted.markdown.length,
          links: anchors.length,
          docs: candidates.length
        })

        if (recipe.delayMs > 0) await sleep(recipe.delayMs)
      } catch (error) {
        if (error instanceof CancelledError) {
          cancelled = true
          break
        }
        stats.errors += 1
        await bus.emit({
          type: 'page.error',
          url: current.url,
          message: error instanceof Error ? error.message : String(error)
        })
        await updateStats()
      }
    }

    stats.finishedAt = new Date().toISOString()
    await setJobStatus(jobId, cancelled ? 'cancelled' : 'done', {
      stats,
      finished: true
    })
    await bus.emit({
      type: 'job.finished',
      stats: {
        pages: stats.pages,
        documents: stats.documents,
        errors: stats.errors,
        startedAt: stats.startedAt,
        finishedAt: stats.finishedAt
      }
    })
  } catch (error) {
    stats.finishedAt = new Date().toISOString()
    await setJobStatus(jobId, error instanceof CancelledError ? 'cancelled' : 'failed', {
      stats,
      error: error instanceof Error ? error.message : String(error),
      finished: true
    })
    await bus.emit({
      type: 'job.failed',
      error: error instanceof Error ? error.message : String(error)
    })
    throw error
  } finally {
    await context?.close().catch(() => undefined)
    await browser?.close().catch(() => undefined)
  }
}
