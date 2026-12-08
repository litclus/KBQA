import { Module } from '@nestjs/common'
import { BootstrapService } from './bootstrap.service.js'
import { LegacyApiController } from './legacy/legacy.controller.js'

@Module({
  controllers: [LegacyApiController],
  providers: [BootstrapService]
})
export class AppModule {}
