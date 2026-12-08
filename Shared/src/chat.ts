import { z } from 'zod'

export const chatRoleSchema = z.enum(['user', 'assistant', 'system'])
export type ChatRole = z.infer<typeof chatRoleSchema>

export const sourceSchema = z.object({
  chunkId: z.string(),
  documentId: z.string(),
  title: z.string(),
  url: z.string().optional(),
  path: z.string().optional(),
  pageFrom: z.number().int().positive().optional(),
  pageTo: z.number().int().positive().optional(),
  content: z.string(),
  score: z.number().optional()
})
export type Source = z.infer<typeof sourceSchema>

export const chatMessageSchema = z.object({
  id: z.string().uuid(),
  sessionId: z.string().uuid(),
  role: chatRoleSchema,
  content: z.string(),
  sources: z.array(sourceSchema).default([]),
  createdAt: z.string()
})
export type ChatMessage = z.infer<typeof chatMessageSchema>

export const chatRequestSchema = z.object({
  message: z.string().min(1).max(8000),
  /** Optional retrieval query when it differs from the display message. */
  query: z.string().max(8000).optional(),
  /** Parsed attachment text injected as retrieval context for this turn. */
  context: z.string().max(60000).optional(),
  sessionId: z.string().uuid().optional()
})
export type ChatRequest = z.infer<typeof chatRequestSchema>

export const chatSseEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('meta'), sessionId: z.string().uuid(), userMessageId: z.string().uuid() }),
  z.object({ type: z.literal('token'), text: z.string() }),
  z.object({ type: z.literal('sources'), sources: z.array(sourceSchema) }),
  z.object({ type: z.literal('done'), sessionId: z.string().uuid(), messageId: z.string().uuid() }),
  z.object({ type: z.literal('error'), message: z.string() })
])
export type ChatSseEvent = z.infer<typeof chatSseEventSchema>

export const chatSessionSchema = z.object({
  id: z.string().uuid(),
  kbId: z.string().uuid(),
  title: z.string(),
  createdAt: z.string(),
  updatedAt: z.string()
})
export type ChatSession = z.infer<typeof chatSessionSchema>
