import { readFileSync } from 'node:fs'
import { createM20RosStream } from './m20RosStream.js'

const script = readFileSync(new URL('./readM20LiveScan.py', import.meta.url), 'utf8')

export function createM20LiveScanStream(env) {
  const topics = new Map([
    ['lidar', { topic: '/LIDAR/POINTS', frame: 'map' }],
    ['aligned', { topic: '/ALIGNED_POINTS', frame: 'map' }],
    ['mapping', { topic: '/LIDAR/POINTS', frame: 'sensor' }],
  ])
  const readers = new Map([...topics].map(([source, { topic, frame }]) => [source, createM20RosStream(env, {
    name: topic,
    subscriber: `/usr/bin/python3 -u - '${topic}' '${frame}' <<'PY'\n${script}\nPY\n`,
    maxLine: 130_000,
  })]))

  return (req, res) => {
    const reader = readers.get(req.query.source ?? 'lidar')
    if (!reader) return res.status(400).json({error: '实时点云来源无效'})
    return reader(req, res)
  }
}
