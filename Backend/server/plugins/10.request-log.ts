import { randomUUID } from 'node:crypto'

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('request', (event) => {
    const started = performance.now()
    const requestId = randomUUID()
    event.context.requestId = requestId
    event.node.res.on('finish', () => {
      console.log(
        JSON.stringify({
          level: event.node.res.statusCode >= 500 ? 'error' : 'info',
          module: 'http',
          requestId,
          method: event.node.req.method,
          path: event.node.req.url,
          status: event.node.res.statusCode,
          ms: Math.round(performance.now() - started)
        })
      )
    })
  })
})
