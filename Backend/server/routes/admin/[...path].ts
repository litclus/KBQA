import { extname } from 'node:path'
import { defineEventHandler, getRequestURL, setResponseStatus } from 'h3'
import { serveSpa } from '../../utils/core/spa'

export default defineEventHandler((event) => {
  const path = getRequestURL(event).pathname
  if (path.startsWith('/admin/assets/') || extname(path)) {
    setResponseStatus(event, 404)
    return 'not found'
  }
  return serveSpa(event)
})
