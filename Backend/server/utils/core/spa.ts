import { createReadStream, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { getRequestURL, sendStream, setHeader, setResponseStatus, type H3Event } from 'h3'

function findIndex(admin: boolean): string | null {
  const candidates = admin
    ? [
        resolve(process.cwd(), 'Backend/.output/public/admin/index.html'),
        resolve(process.cwd(), '.output/public/admin/index.html'),
        resolve(process.cwd(), 'Backend/public/admin/index.html'),
        resolve(process.cwd(), 'public/admin/index.html')
      ]
    : [
        resolve(process.cwd(), 'Backend/.output/public/index.html'),
        resolve(process.cwd(), '.output/public/index.html'),
        resolve(process.cwd(), 'Backend/public/index.html'),
        resolve(process.cwd(), 'public/index.html')
      ]
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

export function serveSpa(event: H3Event) {
  const admin = getRequestURL(event).pathname.startsWith('/admin')
  const index = findIndex(admin)
  if (!index) {
    setResponseStatus(event, 503)
    setHeader(event, 'content-type', 'text/plain; charset=utf-8')
    return admin
      ? 'Admin SPA is not built. Run pnpm --filter @kbqa/admin build.'
      : 'SPA is not built. Run pnpm --filter @kbqa/web build.'
  }
  setHeader(event, 'content-type', 'text/html; charset=utf-8')
  setHeader(event, 'cache-control', 'no-cache')
  return sendStream(event, createReadStream(index))
}
