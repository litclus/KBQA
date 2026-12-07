import { ensureBootstrap } from '../utils/bootstrap'

export default defineNitroPlugin(async () => {
  try {
    await ensureBootstrap()
    console.log('[kbqa] database bootstrap ok')
  } catch (error) {
    console.error('[kbqa] database bootstrap failed:', error instanceof Error ? error.message : error)
  }
})
