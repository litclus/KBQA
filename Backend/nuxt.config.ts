import { config as loadEnv } from 'dotenv'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
loadEnv({ path: resolve(here, '../.env') })

export default defineNuxtConfig({
  compatibilityDate: '2025-01-01',
  ssr: false,
  devtools: { enabled: false },
  app: {
    head: {
      title: 'KBQA API'
    }
  },
  nitro: {
    preset: 'node-server',
    experimental: {
      websocket: true
    }
  },
  build: {
    transpile: ['@kbqa/shared']
  },
  typescript: {
    strict: true,
    typeCheck: false
  },
  devServer: {
    port: 3000
  }
})
