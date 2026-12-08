import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import express from 'express'
import { localMapsPlugin } from './localMapsPlugin.js'
import { createM20ConsoleRouter } from './server/m20ConsoleRouter.js'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const mountM20 = server => {
    const api = express()
    api.disable('x-powered-by')
    api.use(createM20ConsoleRouter(env))
    server.middlewares.use(api)
  }

  return {
    plugins: [vue(), localMapsPlugin(), { name: 'm20-console-api', configureServer: mountM20, configurePreviewServer: mountM20 }],
    server: {
      host: '127.0.0.1',
      port: 5178,
      strictPort: true,
      fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/local-maps/**', '**/.m20-route-maps/**'] },
    },
    preview: { host: '127.0.0.1', port: 5178, strictPort: true },
    build: {
      rollupOptions: {
        input: {
          workbench: fileURLToPath(new URL('./index.html', import.meta.url)),
          poseDemo: fileURLToPath(new URL('./pose-demo.html', import.meta.url)),
        },
      },
    },
  }
})
