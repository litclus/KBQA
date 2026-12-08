import { defineEventHandler, getRequestURL, setResponseStatus } from 'h3'
import { extname } from 'node:path'
import { serveSpa } from '../utils/core/spa'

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

  return serveSpa(event)
})
