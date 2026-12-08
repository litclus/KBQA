import { config } from 'dotenv'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeDb } from '../../server/utils/core/db'
import { ensureBootstrap } from '../../server/utils/core/bootstrap'

const here = dirname(fileURLToPath(import.meta.url))
config({ path: resolve(here, '../../.env') })

ensureBootstrap()
  .then(async () => {
    console.log('[kbqa] migration complete')
    await closeDb()
  })
  .catch(async (error) => {
    console.error('[kbqa] migration failed:', error)
    await closeDb()
    process.exitCode = 1
  })
