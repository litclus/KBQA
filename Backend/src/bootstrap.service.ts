import { Injectable, type OnApplicationBootstrap } from '@nestjs/common'
import { ensureBootstrap } from '../server/utils/core/bootstrap.js'
import { assertProductionConfig } from '../server/utils/config/env.js'
import { warmupModels } from '../server/utils/knowledge/rag.js'

@Injectable()
export class BootstrapService implements OnApplicationBootstrap {
  async onApplicationBootstrap(): Promise<void> {
    try {
      assertProductionConfig()
      await ensureBootstrap()
      console.log('[kbqa] database bootstrap ok')
    } catch (error) {
      console.error(
        '[kbqa] database bootstrap failed:',
        error instanceof Error ? error.message : error
      )
    }
    void warmupModels().catch((error) => {
      console.warn(
        '[kbqa] model warmup failed:',
        error instanceof Error ? error.message : error
      )
    })
  }
}
