import { config } from 'dotenv'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { adminPool, closeDb, withAdminTransaction } from '../../server/utils/core/db'

const here = dirname(fileURLToPath(import.meta.url))
config({ path: resolve(here, '../../.env') })

function migrationDir(): string {
  const candidates = [
    resolve(process.cwd(), 'migrations'),
    resolve(process.cwd(), 'Backend/migrations'),
    resolve(process.cwd(), '../Backend/migrations')
  ]
  const found = candidates.find((candidate) => existsSync(candidate))
  if (!found) throw new Error('Cannot find migrations directory')
  return found
}

function parseArgs(argv: string[]) {
  const stepsIndex = argv.indexOf('--steps')
  return {
    steps: stepsIndex >= 0 ? Math.max(1, Number(argv[stepsIndex + 1] ?? 1)) : 1,
    all: argv.includes('--all'),
    dryRun: argv.includes('--dry-run')
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const directory = migrationDir()
  const applied = await adminPool.query<{ name: string }>(
    `SELECT name FROM schema_migrations ORDER BY name DESC`
  )
  const targets = args.all ? applied.rows : applied.rows.slice(0, args.steps)
  if (!targets.length) {
    console.log('[migrate] nothing to roll back')
    return
  }

  for (const row of targets) {
    const downName = row.name.replace(/\.sql$/, '.down.sql')
    const downPath = resolve(directory, downName)
    if (!existsSync(downPath)) {
      throw new Error(`missing rollback file ${downName} for ${row.name}`)
    }
    console.log(`[migrate] ${args.dryRun ? 'would roll back' : 'rolling back'} ${row.name}`)
    if (args.dryRun) continue
    const sql = readFileSync(downPath, 'utf8')
    await withAdminTransaction(async (client) => {
      await client.query(sql)
      await client.query(`DELETE FROM schema_migrations WHERE name = $1`, [row.name])
    })
  }
  console.log('[migrate] rollback complete')
}

main()
  .catch((error) => {
    console.error('[migrate] rollback failed:', error)
    process.exitCode = 1
  })
  .finally(async () => {
    await closeDb()
  })
