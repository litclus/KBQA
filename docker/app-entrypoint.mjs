import { spawn } from 'node:child_process'

const processes = [
  { name: 'api', command: 'node', args: ['Backend/.output/server/index.mjs'] },
  { name: 'ws', command: 'pnpm', args: ['--filter', '@kbqa/ws', 'start'] },
  { name: 'ingest', command: 'pnpm', args: ['--filter', '@kbqa/crawler', 'ingest'] }
]

let shuttingDown = false
const children = []

function start(definition) {
  const child = spawn(definition.command, definition.args, {
    stdio: 'inherit',
    env: process.env
  })
  children.push(child)
  child.on('exit', (code, signal) => {
    if (shuttingDown) return
    console.error(
      `[app] ${definition.name} exited (code=${code ?? 'null'}, signal=${signal ?? 'null'}); restarting`
    )
    setTimeout(() => start(definition), 2000)
  })
  return child
}

for (const definition of processes) start(definition)

function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`[app] received ${signal}, stopping children`)
  for (const child of children) child.kill('SIGTERM')
  setTimeout(() => process.exit(0), 5000)
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
