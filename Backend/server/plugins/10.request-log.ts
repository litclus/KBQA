import { randomUUID } from 'node:crypto'
import { recordRequest } from '../utils/core/metrics'

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('request', (event) => {
    const started = performance.now()
    const requestId = randomUUID()
    event.context.requestId = requestId
    event.node.res.on('finish', () => {
      const ms = Math.round(performance.now() - started)
      recordRequest(event.node.res.statusCode, ms)
      console.log(
        JSON.stringify({
          level: event.node.res.statusCode >= 500 ? 'error' : 'info',
          module: 'http',
          requestId,
          method: event.node.req.method,
          path: event.node.req.url,
          status: event.node.res.statusCode,
          ms
        })
      )
    })
  })
})
