import type { IncomingMessage, ServerResponse } from 'node:http'
import { pathToFileURL } from 'node:url'
import { createEvent } from 'h3'
import { matchLegacyRoute } from './route-table.js'

type Handler = (event: ReturnType<typeof createEvent>) => unknown

const loaded = new Map<string, Promise<Handler>>()

function loadHandler(file: string): Promise<Handler> {
  const existing = loaded.get(file)
  if (existing) return existing
  const task = import(pathToFileURL(file).href).then((module) => {
    const handler = (module as { default?: Handler }).default
    if (typeof handler !== 'function') {
      throw new Error(`Route ${file} has no default export`)
    }
    return handler
  })
  loaded.set(file, task)
  return task
}

function sendError(res: ServerResponse, error: unknown) {
  if (res.writableEnded) return
  const rawStatus = (error as { statusCode?: unknown })?.statusCode
  const status =
    typeof rawStatus === 'number' && Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599
      ? rawStatus
      : 500
  const data = ((error as { data?: unknown })?.data ?? undefined) as
    | { code?: string; message?: string; details?: unknown }
    | undefined
  const message =
    data?.message ||
    (error as { statusMessage?: string })?.statusMessage ||
    (error instanceof Error ? error.message : String(error))
  if (status >= 500) console.error('[api]', error)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  const payload = {
    data: {
      code: data?.code ?? 'INTERNAL',
      message: message || 'Internal server error',
      ...(data?.details === undefined ? {} : { details: data.details })
    },
    error: {
      code: data?.code ?? 'INTERNAL',
      message: message || 'Internal server error'
    },
    message: message || 'Internal server error'
  }
  res.end(JSON.stringify(payload))
}

/**
 * Executes the existing h3 route handlers inside the Nest HTTP server.
 * Handlers are kept as the single implementation while the API is migrated
 * module by module; new controllers can shadow these paths.
 */
export async function dispatchLegacy(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url || '/', 'http://localhost')
  let match
  try {
    match = matchLegacyRoute(decodeURI(url.pathname), req.method || 'GET')
  } catch (error) {
    sendError(res, error)
    return
  }
  if (!match) {
    sendError(res, Object.assign(new Error('Not found'), { statusCode: 404, data: { code: 'NOT_FOUND', message: '接口不存在' } }))
    return
  }

  const event = createEvent(req as never, res as never)
  event.context.params = match.params
  event.context.requestId = (req as { kbqaRequestId?: string }).kbqaRequestId

  let result: unknown
  try {
    const handler = await loadHandler(match.route.file)
    result = await handler(event)
  } catch (error) {
    sendError(res, error)
    return
  }

  if (res.writableEnded) return
  try {
    if (result === undefined || result === null) {
      res.end()
      return
    }
    if (typeof result === 'string') {
      if (!res.getHeader('content-type')) {
        res.setHeader('content-type', 'text/html; charset=utf-8')
      }
      res.end(result)
      return
    }
    if (Buffer.isBuffer(result) || result instanceof Uint8Array) {
      res.end(result)
      return
    }
    if (!res.getHeader('content-type')) {
      res.setHeader('content-type', 'application/json; charset=utf-8')
    }
    res.end(JSON.stringify(result))
  } catch (error) {
    sendError(res, error)
  }
}
