import express from 'express'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import { simulationRouter } from './simulation.js'

// Keep this dev server independent of the GOS proxy, SSH helpers and site data.
export default defineConfig({
  envDir: false,
  envPrefix: [],
  publicDir: false,
  server: {
    host: '127.0.0.1', port: 5179, strictPort: true,
    headers: { 'Content-Security-Policy': "connect-src 'self' ws://127.0.0.1:5179; frame-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:" },
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/local-maps/**', '**/public/pose-demo/**', '**/.m20-*/**'] },
  },
  plugins: [vue(), {
    name: 'workbench-local-simulation',
    configureServer(server) {
      const app = express()
      app.disable('x-powered-by')
      app.use('/pose-demo-snapshots', express.static('public/pose-demo-snapshots'))
      app.use(simulationRouter())
      server.middlewares.use(app)
    },
    transformIndexHtml(html) {
      return html.replace('<title>', '<title>【本地仿真】')
        .replace('</body>', '<aside style="position:fixed;bottom:2px;left:3px;z-index:9999;pointer-events:none;background:#12384b;color:white;font:12px sans-serif;padding:3px 7px;border-radius:4px">本地仿真 · 未连接实机</aside></body>')
    },
  }],
})
