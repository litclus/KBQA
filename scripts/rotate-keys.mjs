#!/usr/bin/env node
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const args = process.argv.slice(2)
const fileArg = args.find((arg) => arg.startsWith('--file='))?.split('=')[1] || '.env'
const rotateState = args.includes('--rotate-state')
const yes = args.includes('--yes')
const envPath = resolve(fileArg)

if (!existsSync(envPath)) {
  console.error(`[rotate] env file not found: ${envPath}`)
  process.exit(1)
}

const secret = (bytes = 48) => randomBytes(bytes).toString('base64url')
const values = {
  JWT_SECRET: secret(),
  SESSION_SECRET: secret(),
  MCP_TOKEN: secret(32)
}
if (rotateState) values.STATE_ENC_KEY = secret(32)

let content = readFileSync(envPath, 'utf8')
for (const [key, value] of Object.entries(values)) {
  const pattern = new RegExp(`^\\s*${key}=.*$`, 'm')
  content = pattern.test(content)
    ? content.replace(pattern, `${key}=${value}`)
    : `${content.replace(/\s*$/, '')}\n${key}=${value}\n`
}

const backup = `${envPath}.bak.${Date.now()}`
copyFileSync(envPath, backup)
writeFileSync(envPath, content)

console.log(`[rotate] wrote new secrets to ${envPath}`)
console.log(`[rotate] backup: ${backup}`)
if (rotateState) {
  if (!yes) {
    console.log('[rotate] STATE_ENC_KEY changed; existing crawl login states are now unreadable')
    console.log('[rotate] re-run with --rotate-state --yes to clear crawl_states')
  } else {
    const result = spawnSync(
      'docker',
      ['exec', process.env.PG_CONTAINER || 'kbqa-postgres', 'psql', '-U', 'kbqa', '-d', 'kbqa', '-c', 'DELETE FROM crawl_states'],
      { stdio: 'inherit' }
    )
    if (result.status !== 0) console.warn('[rotate] could not clear crawl_states; clear it manually')
  }
}
console.log('[rotate] recreate app/worker to load the new secrets:')
console.log('  docker compose --env-file .env -f docker/compose.yml up -d --force-recreate app worker')
