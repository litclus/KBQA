import { Module } from '@nestjs/common'
import { BootstrapService } from './bootstrap.service'
import { PublicModule } from './modules/public/public.module'
import { AuthModule } from './modules/auth/auth.module'
import { KbsModule } from './modules/kbs/kbs.module'
import { ChatModule } from './modules/chat/chat.module'
import { AnthropicModule } from './modules/anthropic/anthropic.module'
import { SpeechModule } from './modules/speech/speech.module'
import { CrawlModule } from './modules/crawl/crawl.module'
import { EvalModule } from './modules/eval/eval.module'
import { AdminModule } from './modules/admin/admin.module'
import { ApiKeysModule } from './modules/api-keys/api-keys.module'
import { GraphModule } from './modules/graph/graph.module'

@Module({
  imports: [
    PublicModule,
    AuthModule,
    KbsModule,
    ChatModule,
    AnthropicModule,
    SpeechModule,
    CrawlModule,
    EvalModule,
    AdminModule,
    ApiKeysModule,
    GraphModule
  ],
  providers: [BootstrapService]
})
export class AppModule {}
