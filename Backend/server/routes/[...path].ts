import { createReadStream, existsSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { defineEventHandler, getRequestURL, sendStream, setHeader, setResponseStatus } from 'h3'

function findIndex(): string | null {
  const candidates = [
    resolve(process.cwd(), 'Backend/.output/public/index.html'),
    resolve(process.cwd(), '.output/public/index.html'),
    resolve(process.cwd(), 'Backend/public/index.html'),
    resolve(process.cwd(), 'public/index.html')
  ]
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

export default defineEventHandler((event) => {
  const path = getRequestURL(event).pathname
  if (path.startsWith('/api/') || path.startsWith('/_nuxt/') || path.startsWith('/assets/')) {
    setResponseStatus(event, 404)
    return { error: 'not found' }
  }

  // Unknown asset with an extension should 404, not receive index.html.
  if (extname(path)) {
    setResponseStatus(event, 404)
    return 'not found'
  }

  const index = findIndex()
  if (!index) {
    setResponseStatus(event, 404)
    return 'SPA is not built. Run pnpm --filter @kbqa/web build.'
  }

  setHeader(event, 'content-type', 'text/html; charset=utf-8')
  return sendStream(event, createReadStream(index))
})
