import { Module } from '@nestjs/common'
import { EvalController } from './eval.controller'

@Module({ controllers: [EvalController] })
export class EvalModule {}
