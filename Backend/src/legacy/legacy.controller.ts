import { All, Controller, Req, Res } from '@nestjs/common'
import type { Request, Response } from 'express'
import { dispatchLegacy } from './dispatch.js'

@Controller()
export class LegacyApiController {
  @All(['api', 'api/*path'])
  async handle(@Req() req: Request, @Res() res: Response): Promise<void> {
    await dispatchLegacy(req as never, res as never)
  }
}
