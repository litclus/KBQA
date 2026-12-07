import { z } from 'zod'

export const kbRoleSchema = z.enum(['owner', 'editor', 'viewer'])
export type KbRole = z.infer<typeof kbRoleSchema>

export const kbStatusSchema = z.enum(['active', 'deleting', 'deleted'])
export type KbStatus = z.infer<typeof kbStatusSchema>

export const kbSettingsSchema = z.object({
  rerankEnabled: z.boolean().optional(),
  cacheEnabled: z.boolean().optional(),
  analysisEnabled: z.boolean().optional(),
  topK: z.number().int().min(1).max(30).optional(),
  candidateLimit: z.number().int().min(10).max(100).optional(),
  // Per-KB generation overrides. Empty values fall back to environment.
  model: z.string().max(80).optional(),
  temperature: z.number().min(0).max(1).optional(),
  maxTokens: z.number().int().min(256).max(8192).optional(),
  systemPrompt: z.string().max(4000).optional(),
  answerLanguage: z.enum(['auto', 'zh', 'en']).optional()
})
export type KbSettings = z.infer<typeof kbSettingsSchema>

export const kbSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable().optional(),
  schemaName: z.string(),
  roleName: z.string(),
  status: kbStatusSchema,
  role: kbRoleSchema.optional(),
  settings: kbSettingsSchema.optional(),
  createdAt: z.string(),
  updatedAt: z.string()
})
export type Kb = z.infer<typeof kbSchema>

export const createKbInputSchema = z.object({
  name: z.string().min(1, '知识库名称不能为空').max(80),
  slug: z
    .string()
    .min(2)
    .max(40)
    .regex(/^[a-z0-9][a-z0-9-]*$/, 'slug 只能包含小写字母、数字和短横线')
    .optional(),
  description: z.string().max(500).optional()
})
export type CreateKbInput = z.infer<typeof createKbInputSchema>

export const kbMemberSchema = z.object({
  userId: z.string().uuid(),
  username: z.string(),
  role: kbRoleSchema
})
export type KbMember = z.infer<typeof kbMemberSchema>

export const addKbMemberInputSchema = z.object({
  username: z.string().min(1),
  role: kbRoleSchema
})
export type AddKbMemberInput = z.infer<typeof addKbMemberInputSchema>
