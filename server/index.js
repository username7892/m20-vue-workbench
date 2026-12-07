import express from 'express'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { localMapsMiddleware } from '../localMapsPlugin.js'
import { createM20ConsoleRouter } from './m20ConsoleRouter.js'

for (const filename of ['.env.local', '.env']) {
  const file = new URL(`../${filename}`, import.meta.url)
  if (existsSync(file)) process.loadEnvFile(file)
}

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const entry = fileURLToPath(new URL('../dist/index.html', import.meta.url))
const port = Number(process.env.PORT || 5178)

if (!existsSync(entry)) throw new Error('缺少前端构建，请先运行 npm run build')
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须是 1–65535 之间的整数')

const app = express()
app.disable('x-powered-by')
app.use(localMapsMiddleware(root))
app.use(createM20ConsoleRouter())
app.use(express.static(dist))
app.get(/^(?!\/(?:assets|pose-demo)(?:\/|$)).*/, (req, res) => res.sendFile(entry))
app.listen(port, '127.0.0.1', () => console.log(`M20 巡检工作台 http://127.0.0.1:${port}/inspection`))
