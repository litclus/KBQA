import { z } from 'zod'

export const usernameSchema = z
  .string()
  .min(3, '用户名至少 3 个字符')
  .max(32, '用户名最多 32 个字符')
  .regex(/^[a-zA-Z0-9_\-\u4e00-\u9fa5]+$/, '用户名只能包含字母、数字、下划线、短横线或中文')

export const passwordSchema = z.string().min(8, '密码至少 8 位').max(128, '密码最多 128 位')

export const userRoleSchema = z.enum(['user', 'admin'])
export type UserRole = z.infer<typeof userRoleSchema>

export const userPublicSchema = z.object({
  id: z.string().uuid(),
  username: z.string(),
  email: z.string().nullable().optional(),
  role: userRoleSchema,
  createdAt: z.string()
})
export type UserPublic = z.infer<typeof userPublicSchema>

export const captchaResponseSchema = z.object({
  id: z.string(),
  svg: z.string(),
  expiresIn: z.number()
})
export type CaptchaResponse = z.infer<typeof captchaResponseSchema>

export const registerInputSchema = z.object({
  username: usernameSchema,
  email: z.string().email('邮箱格式不正确').optional().or(z.literal('')),
  password: passwordSchema,
  captchaId: z.string().min(1),
  captchaText: z.string().min(1)
})
export type RegisterInput = z.infer<typeof registerInputSchema>

export const loginInputSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1)
})
export type LoginInput = z.infer<typeof loginInputSchema>

export const authResponseSchema = z.object({
  user: userPublicSchema
})
export type AuthResponse = z.infer<typeof authResponseSchema>
