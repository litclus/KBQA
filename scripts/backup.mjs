#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { createWriteStream, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const container = process.env.PG_CONTAINER || 'kbqa-postgres'
const user = process.env.PG_USER || 'kbqa'
const database = process.env.PG_DB || 'kbqa'
const artifactsVolume = process.env.ARTIFACTS_VOLUME || 'kbqa_artifacts'
const backupDir = resolve(process.env.BACKUP_DIR || 'backups')
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const dbFile = resolve(backupDir, `kbqa-${stamp}.dump`)
const artifactsFile = resolve(backupDir, `artifacts-${stamp}.tar.gz`)
const includeArtifacts = !process.argv.includes('--db-only')

function run(command, args, stdout) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', stdout ? 'pipe' : 'inherit', 'inherit'] })
    if (stdout) child.stdout.pipe(stdout, { end: false })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolvePromise()
      else reject(new Error(`${command} exited with code ${code}`))
    })
  })
}

async function main() {
  mkdirSync(backupDir, { recursive: true })

  console.log(`[backup] dumping ${database} to ${dbFile}`)
  const dbStream = createWriteStream(dbFile)
  await run(
    'docker',
    ['exec', container, 'pg_dump', '-U', user, '-d', database, '-Fc'],
    dbStream
  )
  await new Promise((resolvePromise) => dbStream.end(resolvePromise))

  let artifactsOk = false
  if (includeArtifacts) {
    console.log(`[backup] archiving volume ${artifactsVolume} to ${artifactsFile}`)
    const artStream = createWriteStream(artifactsFile)
    try {
      await run(
        'docker',
        ['run', '--rm', '-v', `${artifactsVolume}:/data:ro`, 'alpine:3.20', 'tar', 'czf', '-', '-C', '/data', '.'],
        artStream
      )
      await new Promise((resolvePromise) => artStream.end(resolvePromise))
      artifactsOk = true
    } catch (error) {
      artStream.destroy()
      console.warn(`[backup] artifacts skipped: ${error.message}`)
    }
  }

  const manifest = {
    createdAt: new Date().toISOString(),
    database: dbFile,
    databaseBytes: statSync(dbFile).size,
    artifacts: artifactsOk ? artifactsFile : null,
    artifactsBytes: artifactsOk ? statSync(artifactsFile).size : 0
  }
  writeFileSync(resolve(backupDir, `manifest-${stamp}.json`), JSON.stringify(manifest, null, 2))
  console.log(`[backup] done: ${dbFile} (${manifest.databaseBytes} bytes)`)
  if (artifactsOk) console.log(`[backup] done: ${artifactsFile} (${manifest.artifactsBytes} bytes)`)
}

main().catch((error) => {
  console.error(`[backup] failed: ${error.message}`)
  process.exit(1)
})
