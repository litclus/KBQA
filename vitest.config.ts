import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['Shared/src/**/*.test.ts', 'Crawler/**/src/**/*.test.ts', 'Backend/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/.nuxt/**', '**/.output/**', '**/dist/**'],
    environment: 'node',
    globals: true
  }
})
