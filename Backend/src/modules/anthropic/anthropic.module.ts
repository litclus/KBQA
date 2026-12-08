import { Module } from '@nestjs/common'
import { AnthropicController } from './anthropic.controller'

@Module({ controllers: [AnthropicController] })
export class AnthropicModule {}
