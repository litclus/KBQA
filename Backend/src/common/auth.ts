import {
  Injectable,
  createParamDecorator,
  type CanActivate,
  type ExecutionContext
} from '@nestjs/common'
import type { Request } from 'express'
import {
  requireAdmin,
  requireUser,
  type UserRow
} from '../../server/utils/security/auth'

export type AuthedRequest = Request & { user?: UserRow }

@Injectable()
export class SessionGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthedRequest>()
    request.user = await requireUser(request)
    return true
  }
}

@Injectable()
export class AdminGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthedRequest>()
    request.user = await requireAdmin(request)
    return true
  }
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): UserRow => {
    const request = context.switchToHttp().getRequest<AuthedRequest>()
    if (!request.user) throw new Error('SessionGuard is required for CurrentUser')
    return request.user
  }
)
