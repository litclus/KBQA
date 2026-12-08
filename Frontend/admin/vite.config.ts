import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ command }) => {
  const dev = command === 'serve'
  return {
    plugins: [react()],
    base: '/admin/',
    define: {
      __WEB_URL__: JSON.stringify(process.env.WEB_URL || (dev ? 'http://localhost:3000/' : '/')),
      __LOGIN_URL__: JSON.stringify(
        process.env.LOGIN_URL || (dev ? 'http://localhost:3000/login' : '/login')
      )
    },
    server: {
      port: 9090,
      host: '0.0.0.0',
      strictPort: true,
      proxy: {
        '/api': {
          target: process.env.API_PROXY || 'http://127.0.0.1:8080',
          changeOrigin: true
        },
        '/ws': {
          target: process.env.WS_PROXY || 'ws://127.0.0.1:3001',
          ws: true,
          changeOrigin: true
        }
      }
    },
    build: {
      outDir: 'dist',
      sourcemap: false
    }
  }
})
