import { ensureBootstrap } from '../utils/bootstrap'
import { assertProductionConfig } from '../utils/env'

export default defineNitroPlugin(async () => {
  try {
    assertProductionConfig()
    await ensureBootstrap()
    console.log('[kbqa] database bootstrap ok')
  } catch (error) {
    console.error('[kbqa] database bootstrap failed:', error instanceof Error ? error.message : error)
  }
})
