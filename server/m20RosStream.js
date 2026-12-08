import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { m20NosSshArgs } from './m20NosSsh.js'

const profile = readFileSync(new URL('./m20RosProfile.sh', import.meta.url), 'utf8')

export function createM20RosStream(env, {name, subscriber, maxLine = 1024}) {
  const args = m20NosSshArgs(env)
  const clients = new Map()
  let reader = null

  function start() {
    const child = spawn('ssh', [...args, 'bash -s'], {
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    reader = child
    createInterface({ input: child.stdout }).on('line', line => {
      if (reader !== child || !line.startsWith('{') || line.length > maxLine) return
      const event = `data: ${line}\n\n`
      const now = Date.now()
      for (const [client, blockedAt] of clients) {
        if (client.destroyed || client.writableEnded) continue
        if (client.writableNeedDrain) {
          if (blockedAt && now - blockedAt > 5000) client.destroy()
          continue
        }
        clients.set(client, client.write(event) ? 0 : now)
      }
    })
    child.stdin.on('error', () => child.kill())
    child.on('error', error => console.error(`M20 ${name} SSH:`, error.message))
    child.on('close', () => {
      if (reader !== child) return
      reader = null
      for (const client of clients.keys()) client.end()
      clients.clear()
    })
    child.stdin.end(profile + '\n' + subscriber)
  }

  return (req, res) => {
    if (!args || req.method === 'HEAD') return res.status(204).end()
    res.set({'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})
    res.flushHeaders()
    res.write('retry: 3000\n\n')
    clients.set(res, 0)
    res.on('close', () => {
      clients.delete(res)
      if (clients.size || !reader) return
      const child = reader
      reader = null
      child.kill()
    })
    if (!reader) start()
  }
}
