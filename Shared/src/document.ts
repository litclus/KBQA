import { z } from 'zod'

export const blockTypeSchema = z.enum([
  'paragraph',
  'list',
  'table',
  'code',
  'figure',
  'caption',
  'quote',
  'note'
])
export type BlockType = z.infer<typeof blockTypeSchema>

export interface Block {
  type: BlockType
  text: string
  markdown?: string
  page?: number
  bbox?: [number, number, number, number]
  meta?: Record<string, unknown>
}

export const blockSchema: z.ZodType<Block> = z.object({
  type: blockTypeSchema,
  text: z.string(),
  markdown: z.string().optional(),
  page: z.number().int().positive().optional(),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  meta: z.record(z.unknown()).optional()
})

export interface Section {
  id?: string
  level: number
  heading: string
  path: string
  pageFrom?: number
  pageTo?: number
  blocks: Block[]
  children: Section[]
}

export const sectionSchema: z.ZodType<Section> = z.lazy(() =>
  z.object({
    id: z.string().optional(),
    level: z.number().int().min(0).max(6),
    heading: z.string(),
    path: z.string(),
    pageFrom: z.number().int().positive().optional(),
    pageTo: z.number().int().positive().optional(),
    blocks: z.array(blockSchema),
    children: z.array(sectionSchema)
  })
)

export const documentStatusSchema = z.enum(['ok', 'empty', 'unsupported_scanned', 'error'])
export type DocumentStatus = z.infer<typeof documentStatusSchema>

export const documentAstSchema = z.object({
  title: z.string(),
  sourceType: z.enum(['html', 'pdf', 'docx', 'doc', 'pptx', 'xlsx', 'csv', 'text', 'markdown']),
  sourceUrl: z.string().optional(),
  lang: z.string().optional(),
  pageCount: z.number().int().nonnegative().optional(),
  status: documentStatusSchema.default('ok'),
  sections: z.array(sectionSchema),
  metadata: z.record(z.unknown()).default({})
})
export type DocumentAst = z.infer<typeof documentAstSchema>

export const sectionTypeSchema = z.enum([
  'concept',
  'procedure',
  'faq',
  'api',
  'reference',
  'table',
  'code',
  'other'
])
export type SectionType = z.infer<typeof sectionTypeSchema>

export const sectionAnalysisSchema = z.object({
  summary: z.string().default(''),
  keywords: z.array(z.string()).default([]),
  entities: z.array(z.string()).default([]),
  questions: z.array(z.string()).default([]),
  sectionType: sectionTypeSchema.default('other'),
  answerable: z.boolean().default(true),
  verified: z.boolean().default(false),
  unsupportedClaims: z.array(z.string()).default([])
})
export type SectionAnalysis = z.infer<typeof sectionAnalysisSchema>

export const chunkingConfigSchema = z.object({
  maxSectionChars: z.number().int().min(400).default(2400),
  minSectionChars: z.number().int().min(0).default(120),
  overlapBlocks: z.number().int().min(0).max(3).default(1),
  keepTablesWhole: z.boolean().default(true),
  maxTableChars: z.number().int().min(500).default(6000),
  keepCodeWhole: z.boolean().default(true),
  maxCodeChars: z.number().int().min(500).default(6000),
  skipSectionTypes: z.array(z.string()).default(['toc', 'nav', 'references'])
})
export type ChunkingConfig = z.infer<typeof chunkingConfigSchema>
