import { z } from 'zod'

export const crawlJobStatusSchema = z.enum([
  'queued',
  'running',
  'waiting_input',
  'paused',
  'cancelling',
  'done',
  'failed',
  'cancelled'
])
export type CrawlJobStatus = z.infer<typeof crawlJobStatusSchema>

export const crawlRecipeSchema = z.object({
  seedUrls: z.array(z.string().url()).min(1, '至少一个入口 URL'),
  allowedHosts: z.array(z.string()).default([]),
  includePatterns: z.array(z.string()).default([]),
  excludePatterns: z.array(z.string()).default([]),
  maxPages: z.number().int().min(1).max(10000).default(100),
  maxDepth: z.number().int().min(0).max(10).default(3),
  delayMs: z.number().int().min(0).max(60000).default(500),
  concurrency: z.number().int().min(1).max(4).default(1),
  waitUntil: z.enum(['load', 'domcontentloaded', 'networkidle']).default('networkidle'),
  waitForSelector: z.string().optional(),
  scroll: z.boolean().default(false),
  userAgent: z.string().optional(),
  // Explicit opt-in for local fixtures; keep false for untrusted sites.
  allowPrivateNetwork: z.boolean().default(false),
  allowInvalidTls: z.boolean().default(false),
  extract: z
    .object({
      mainContent: z.enum(['readability', 'body', 'selector']).default('readability'),
      selector: z.string().optional(),
      removeSelectors: z.array(z.string()).default([]),
      titleSelector: z.string().optional()
    })
    .default({}),
  documentPolicy: z
    .object({
      discover: z.boolean().default(true),
      autoInclude: z.boolean().default(false),
      confirm: z.boolean().default(true),
      extensions: z
        .array(z.string())
        .default(['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.csv']),
      maxFileSizeMB: z.number().int().min(1).max(500).default(50)
    })
    .default({}),
  auth: z
    .object({
      mode: z.enum(['none', 'interactive', 'storageState']).default('interactive'),
      storageStateId: z.string().optional()
    })
    .default({}),
  schedule: z.string().optional()
})
export type CrawlRecipe = z.infer<typeof crawlRecipeSchema>

export const authFieldSchema = z.object({
  name: z.string(),
  label: z.string(),
  type: z.enum(['text', 'password', 'captcha', 'hidden', 'submit']),
  selector: z.string(),
  placeholder: z.string().optional(),
  value: z.string().optional()
})
export type AuthField = z.infer<typeof authFieldSchema>

export const docCandidateSchema = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string().optional(),
  type: z.string(),
  sizeBytes: z.number().int().nonnegative().optional(),
  selected: z.boolean().optional()
})
export type DocCandidate = z.infer<typeof docCandidateSchema>

const baseEvent = { jobId: z.string().uuid(), at: z.string() }

export const crawlEventSchema = z.discriminatedUnion('type', [
  z.object({
    ...baseEvent,
    type: z.literal('job.started'),
    seedUrls: z.array(z.string())
  }),
  z.object({
    ...baseEvent,
    type: z.literal('job.progress'),
    done: z.number(),
    queued: z.number(),
    currentUrl: z.string().optional()
  }),
  z.object({
    ...baseEvent,
    type: z.literal('page.navigated'),
    pageId: z.string(),
    url: z.string(),
    title: z.string().optional(),
    screenshot: z.string().optional()
  }),
  z.object({
    ...baseEvent,
    type: z.literal('page.extracted'),
    pageId: z.string(),
    url: z.string(),
    title: z.string().optional(),
    chars: z.number(),
    links: z.number(),
    docs: z.number()
  }),
  z.object({
    ...baseEvent,
    type: z.literal('page.error'),
    url: z.string(),
    message: z.string()
  }),
  z.object({
    ...baseEvent,
    type: z.literal('docs.found'),
    pageId: z.string(),
    url: z.string(),
    docs: z.array(docCandidateSchema)
  }),
  z.object({
    ...baseEvent,
    type: z.literal('auth.required'),
    pageId: z.string(),
    url: z.string(),
    screenshot: z.string().optional(),
    captcha: z.string().optional(),
    fields: z.array(authFieldSchema)
  }),
  z.object({
    ...baseEvent,
    type: z.literal('auth.result'),
    ok: z.boolean(),
    message: z.string()
  }),
  z.object({
    ...baseEvent,
    type: z.literal('job.paused'),
    reason: z.string()
  }),
  z.object({
    ...baseEvent,
    type: z.literal('job.finished'),
    stats: z.object({
      pages: z.number(),
      documents: z.number(),
      errors: z.number(),
      startedAt: z.string().optional(),
      finishedAt: z.string().optional()
    })
  }),
  z.object({
    ...baseEvent,
    type: z.literal('job.failed'),
    error: z.string()
  }),
  z.object({
    ...baseEvent,
    type: z.literal('log'),
    level: z.enum(['debug', 'info', 'warn', 'error']),
    message: z.string()
  })
])
export type CrawlEvent = z.infer<typeof crawlEventSchema>

export const crawlInputSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('auth.submit'), values: z.record(z.string()) }),
  z.object({ type: z.literal('auth.click'), x: z.number(), y: z.number() }),
  z.object({ type: z.literal('docs.select'), ids: z.array(z.string()) }),
  z.object({ type: z.literal('job.cancel') }),
  z.object({ type: z.literal('ping') })
])
export type CrawlInput = z.infer<typeof crawlInputSchema>

export const crawlJobSchema = z.object({
  id: z.string().uuid(),
  kbId: z.string().uuid(),
  targetId: z.string().uuid().nullable().optional(),
  status: crawlJobStatusSchema,
  stats: z.record(z.unknown()).default({}),
  error: z.string().nullable().optional(),
  createdAt: z.string(),
  startedAt: z.string().nullable().optional(),
  finishedAt: z.string().nullable().optional()
})
export type CrawlJob = z.infer<typeof crawlJobSchema>

export const crawlTargetSchema = z.object({
  id: z.string().uuid(),
  kbId: z.string().uuid(),
  name: z.string(),
  recipe: crawlRecipeSchema,
  enabled: z.boolean().default(true),
  schedule: z.string().nullable().optional(),
  scheduleMinutes: z.number().int().min(1).max(10080).nullable().optional(),
  nextRunAt: z.string().nullable().optional(),
  lastRunAt: z.string().nullable().optional(),
  createdAt: z.string()
})
export type CrawlTarget = z.infer<typeof crawlTargetSchema>

export const updateCrawlTargetInputSchema = z.object({
  enabled: z.boolean().optional(),
  scheduleMinutes: z.number().int().min(1).max(10080).nullable().optional()
})
export type UpdateCrawlTargetInput = z.infer<typeof updateCrawlTargetInputSchema>
