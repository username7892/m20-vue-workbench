import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { localMapsPlugin } from './localMapsPlugin.js'

export default defineConfig({
  plugins: [vue(), localMapsPlugin()],
  server: { fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/local-maps/**'] } },
  build: {
    rollupOptions: {
      input: {
        workbench: fileURLToPath(new URL('./index.html', import.meta.url)),
        poseDemo: fileURLToPath(new URL('./pose-demo.html', import.meta.url)),
      },
    },
  },
})
