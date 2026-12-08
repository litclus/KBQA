import { Module } from '@nestjs/common'
import { KbsController } from './kbs.controller'

@Module({ controllers: [KbsController] })
export class KbsModule {}
