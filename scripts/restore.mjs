#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { createReadStream, existsSync } from 'node:fs'
import { resolve } from 'node:path'

const container = process.env.PG_CONTAINER || 'kbqa-postgres'
const user = process.env.PG_USER || 'kbqa'
const database = process.env.PG_DB || 'kbqa'
const artifactsVolume = process.env.ARTIFACTS_VOLUME || 'kbqa_artifacts'
const args = process.argv.slice(2)
const yes = args.includes('--yes')
const fileArg = args.find((arg) => !arg.startsWith('--'))
const artifactsArg = args.find((arg) => arg.startsWith('--artifacts='))?.split('=')[1]

function run(command, argv, stdin) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, argv, {
      stdio: [stdin ? 'pipe' : 'inherit', 'inherit', 'inherit']
    })
    if (stdin) stdin.pipe(child.stdin)
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolvePromise()
      else reject(new Error(`${command} exited with code ${code}`))
    })
  })
}

async function main() {
  if (!fileArg) {
    console.error('usage: pnpm restore -- <dump-file> --yes [--artifacts=<tar.gz>]')
    process.exit(1)
  }
  const file = resolve(fileArg)
  if (!existsSync(file)) {
    console.error(`[restore] file not found: ${file}`)
    process.exit(1)
  }
  if (!yes) {
    console.error('[restore] this overwrites the current database.')
    console.error('[restore] stop the app first, then re-run with --yes.')
    process.exit(1)
  }

  console.log(`[restore] restoring ${file} into ${database}`)
  console.log('[restore] app should be stopped before restoring')
  await run(
    'docker',
    ['exec', '-i', container, 'pg_restore', '-U', user, '-d', database, '--clean', '--if-exists', '--no-owner'],
    createReadStream(file)
  )

  if (artifactsArg) {
    const archive = resolve(artifactsArg)
    if (!existsSync(archive)) throw new Error(`artifacts archive not found: ${archive}`)
    console.log(`[restore] restoring artifacts into ${artifactsVolume}`)
    await run(
      'docker',
      ['run', '--rm', '-i', '-v', `${artifactsVolume}:/data`, 'alpine:3.20', 'tar', 'xzf', '-', '-C', '/data'],
      createReadStream(archive)
    )
  }

  console.log('[restore] done; start the app and run migrations if needed')
}

main().catch((error) => {
  console.error(`[restore] failed: ${error.message}`)
  process.exit(1)
})
