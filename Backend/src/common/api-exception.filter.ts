import {
  Catch,
  HttpException,
  HttpStatus,
  type ArgumentsHost,
  type ExceptionFilter
} from '@nestjs/common'
import type { Response } from 'express'
import { ApiException } from '../../server/utils/core/http'

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>()

    if (exception instanceof ApiException) {
      const payload = exception.getResponse() as { data: Record<string, unknown> }
      const status = exception.getStatus()
      response.status(status).json({
        data: payload.data,
        error: { code: payload.data.code, message: payload.data.message },
        message: payload.data.message
      })
      return
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus()
      const payload = exception.getResponse()
      const message =
        typeof payload === 'string'
          ? payload
          : ((payload as { message?: string | string[] }).message ?? exception.message)
      const text = Array.isArray(message) ? message.join('; ') : String(message)
      response.status(status).json({
        data: { code: 'VALIDATION_FAILED', message: text },
        error: { code: 'VALIDATION_FAILED', message: text },
        message: text
      })
      return
    }

    console.error('[api]', exception)
    const message = exception instanceof Error ? exception.message : String(exception)
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      data: { code: 'INTERNAL', message },
      error: { code: 'INTERNAL', message },
      message
    })
  }
}
