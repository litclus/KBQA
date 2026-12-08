import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import express from 'express'
import { config as loadEnv } from 'dotenv'
import { AppModule } from './app.module.js'
import { ApiExceptionFilter } from './common/api-exception.filter.js'
import { recordRequest } from '../server/utils/core/metrics.js'

const here = dirname(fileURLToPath(import.meta.url))
loadEnv({ path: resolve(here, '../../.env') })
loadEnv({ path: resolve(here, '../.env') })

const port = Number(process.env.PORT || process.env.NITRO_PORT || 8080)

function findPublicDir(): string | null {
  const candidates = [
    resolve(process.cwd(), 'public'),
    resolve(process.cwd(), 'Backend/public')
  ]
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

function installMiddleware(app: NestExpressApplication) {
  const server = app.getHttpAdapter().getInstance() as express.Express

  server.use((req, res, next) => {
    const started = performance.now()
    const requestId = randomUUID()
    ;(req as express.Request & { kbqaRequestId?: string }).kbqaRequestId = requestId
    res.on('finish', () => {
      const ms = Math.round(performance.now() - started)
      recordRequest(res.statusCode, ms)
      console.log(
        JSON.stringify({
          level: res.statusCode >= 500 ? 'error' : 'info',
          module: 'http',
          requestId,
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          ms
        })
      )
    })
    next()
  })

  const publicDir = findPublicDir()
  if (!publicDir) return
  const chatIndex = join(publicDir, 'index.html')
  const adminIndex = join(publicDir, 'admin/index.html')

  server.use(express.static(publicDir, { index: false, redirect: false }))
  server.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) {
      next()
      return
    }
    if (req.path === '/admin' || req.path.startsWith('/admin/')) {
      if (existsSync(adminIndex)) res.sendFile(adminIndex)
      else next()
      return
    }
    if (existsSync(chatIndex)) res.sendFile(chatIndex)
    else next()
  })
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error', 'warn']
  })
  app.setGlobalPrefix('api')
  app.useGlobalFilters(new ApiExceptionFilter())
  app.enableShutdownHooks()
  installMiddleware(app)
  await app.listen(port, '0.0.0.0')
  console.log(`[kbqa] NestJS API listening on http://0.0.0.0:${port}`)
}

bootstrap().catch((error) => {
  console.error('[kbqa] failed to start:', error)
  process.exit(1)
})
