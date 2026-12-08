import { spawn } from 'node:child_process'

const processes = [
  { name: 'api', command: 'pnpm', args: ['--filter', '@kbqa/backend', 'start'] },
  { name: 'ws', command: 'pnpm', args: ['--filter', '@kbqa/ws', 'start'] },
  { name: 'ingest', command: 'pnpm', args: ['--filter', '@kbqa/crawler', 'ingest'] },
  { name: 'eval', command: 'pnpm', args: ['--filter', '@kbqa/backend', 'eval'] },
  { name: 'scheduler', command: 'pnpm', args: ['--filter', '@kbqa/backend', 'scheduler'] },
  { name: 'notifier', command: 'pnpm', args: ['--filter', '@kbqa/backend', 'notifier'] },
  { name: 'metrics', command: 'pnpm', args: ['--filter', '@kbqa/backend', 'metrics'] },
  { name: 'mcp', command: 'pnpm', args: ['--filter', '@kbqa/mcp', 'start'] }
]

let shuttingDown = false
const children = []
const restarts = new Map()

function start(definition) {
  const startedAt = Date.now()
  const child = spawn(definition.command, definition.args, {
    stdio: 'inherit',
    env: process.env
  })
  children.push(child)
  child.on('exit', (code, signal) => {
    if (shuttingDown) return
    const previous = restarts.get(definition.name) ?? 0
    const attempts = Date.now() - startedAt > 60_000 ? 0 : previous + 1
    restarts.set(definition.name, attempts)
    const delay = Math.min(30_000, 2000 * 2 ** Math.min(attempts, 4))
    console.error(
      `[app] ${definition.name} exited (code=${code ?? 'null'}, signal=${signal ?? 'null'}); restarting in ${delay}ms`
    )
    setTimeout(() => start(definition), delay)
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
