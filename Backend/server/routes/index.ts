import { createReadStream, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineEventHandler, sendStream, setHeader, setResponseStatus } from 'h3'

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
  const index = findIndex()
  if (!index) {
    setResponseStatus(event, 200)
    setHeader(event, 'content-type', 'text/plain; charset=utf-8')
    return 'KBQA API is running. Build Frontend/web and restart the app to serve the SPA.'
  }
  setHeader(event, 'content-type', 'text/html; charset=utf-8')
  return sendStream(event, createReadStream(index))
})
