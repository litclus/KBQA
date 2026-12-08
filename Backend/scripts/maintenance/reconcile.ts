import { config } from 'dotenv'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeDb } from '../../server/utils/core/db'
import { reconcileKbDatabase } from '../../server/utils/knowledge/reconcile'

const here = dirname(fileURLToPath(import.meta.url))
config({ path: resolve(here, '../../.env') })

reconcileKbDatabase()
  .then(async (result) => {
    console.log('[kbqa] reconcile:', result)
    await closeDb()
  })
  .catch(async (error) => {
    console.error('[kbqa] reconcile failed:', error)
    await closeDb()
    process.exitCode = 1
  })
