import { createReadStream } from 'node:fs'
import { defineEventHandler, getRequestURL, sendStream, setHeader, setResponseStatus } from 'h3'
import { requireUser } from '../../../utils/security/auth'
import { artifactPath, contentTypeFor, requireJobAccess } from '../../../utils/knowledge/crawl'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const raw = decodeURIComponent(getRequestURL(event).pathname.replace(/^\/api\/crawl\/artifacts\/?/, ''))
  const [jobId] = raw.split('/')
  if (!jobId) {
    setResponseStatus(event, 404)
    return 'not found'
  }
  await requireJobAccess(user, jobId)
  const filePath = artifactPath(raw)
  if (!filePath) {
    setResponseStatus(event, 404)
    return 'not found'
  }
  setHeader(event, 'content-type', contentTypeFor(filePath))
  setHeader(event, 'cache-control', 'private, max-age=60')
  return sendStream(event, createReadStream(filePath))
})
