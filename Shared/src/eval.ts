import { z } from 'zod'

export const evalRunSettingsSchema = z.object({
  topK: z.number().int().min(1).max(30).optional(),
  candidateLimit: z.number().int().min(10).max(100).optional(),
  rerankEnabled: z.boolean().optional()
})
export type EvalRunSettings = z.infer<typeof evalRunSettingsSchema>
