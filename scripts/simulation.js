import express from 'express'
import { crc32, deflateSync, gzipSync } from 'node:zlib'
import { generateScene } from '../src/workbench/map/generateScene.js'

// The 2D, 3D and playback views consume three formats of the same synthetic scene.
const id = 'sim-workshop'
const metadata = { width: 320, height: 200, resolution: .1, originX: 0, originY: 0, originYaw: 0,
  freeThreshold: .196, occupiedThreshold: .65 }
const trajectory = [[3, 3.5], [29, 3.5], [29, 16.8], [3, 16.8], [3, 3.5]].map(([x, y]) => ({ x, y, z: 0 }))

function grayPng(width, height, pixels) {
  function chunk(name, data) {
    const result = Buffer.alloc(12 + data.length)
    result.writeUInt32BE(data.length)
    result.write(name, 4)
    data.copy(result, 8)
    result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4)
    return result
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  const rows = Buffer.alloc((width + 1) * height) // PNG filter byte 0 before each row
  for (let i = 0; i < height; i++) pixels.copy(rows, i * (width + 1) + 1, i * width, (i + 1) * width)
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

function makeAssets() {
  const { width, height, resolution } = metadata
  const { structures, positions } = generateScene({ id, width: width * resolution, height: height * resolution })
  const pixels = Buffer.alloc(width * height, 254)
  for (const { x, y, w, h } of structures) {
    for (let row = Math.floor(y / resolution); row < (y + h) / resolution; row++) {
      const offset = (height - 1 - row) * width
      pixels.fill(0, offset + Math.floor(x / resolution), offset + Math.ceil((x + w) / resolution))
    }
  }
  const xyz = Buffer.alloc(positions.byteLength)
  positions.forEach((coord, i) => xyz.writeFloatLE(coord, i * 4))
  const count = positions.length / 3
  const header = ['VERSION 0.7', 'FIELDS x y z', 'SIZE 4 4 4', 'TYPE F F F', 'COUNT 1 1 1',
    'WIDTH ' + count, 'HEIGHT 1', 'VIEWPOINT 0 0 0 1 0 0 0', 'POINTS ' + count, 'DATA binary', ''].join('\n')
  return {
    grid: { ...metadata, widthCells: width, heightCells: height, pixels: pixels.toString('base64') },
    cloud: Buffer.concat([Buffer.from(header), xyz]),
    png: grayPng(width, height, pixels), compressed: gzipSync(xyz),
  }
}

function pose(seconds) {
  const step = seconds / 12
  const index = Math.floor(step) % (trajectory.length - 1)
  const a = trajectory[index], b = trajectory[index + 1]
  const t = step % 1
  return { frame: 'map', mapId: id, mapRevision: 'sim-1', z: 0, roll: 0, pitch: 0,
    x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), yaw: Math.atan2(b.y - a.y, b.x - a.x) }
}

export function simulationRouter() {
  const app = express.Router()
  const assets = makeAssets()
  const start = performance.now()
  const current = () => pose((performance.now() - start) / 1000)
  app.get('/', (_, res) => res.redirect('/inspection'))
  app.get('/local-maps/catalog.json', (_, res) => res.json([]))
  app.get('/pose-demo/catalog.json', (_, res) => res.json([{ id, label: '演示车间 · 位姿回放', metadata, trajectory }]))
  app.get('/pose-demo/' + id + '/grid.png', (_, res) => res.type('png').send(assets.png))
  app.get('/pose-demo/' + id + '/cloud.bin', (_, res) => res.type('bin').send(assets.compressed))
  app.use(['/local-maps', '/pose-demo'], (_, res) => res.sendStatus(404))
  app.use('/legacy-open', (_, res) => res.status(404).json({ error: '本地仿真未连接旧平台' }))

  const api = express.Router()
  app.use('/api', api)
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (req.method !== 'GET') return res.status(405).json({ error: '本地预览只读，请到「仿真测试」操作模拟设备' })
    next()
  })
  api.get('/workbench/maps', (_, res) => res.json({ activeId: id, maps: [id], revisions: { [id]: 'sim-1' } }))
  api.get('/workbench/maps/' + id + '/grid', (_, res) => res.json(assets.grid))
  api.get('/workbench/maps/' + id + '/cloud', (_, res) => res.type('bin').send(assets.cloud))
  api.get('/workbench/odom', (_, res) => {
    res.type('text/event-stream')
    const send = () => {
      if (!res.writableNeedDrain) res.write('data: ' + JSON.stringify(current()) + '\n\n')
    }
    send()
    const timer = setInterval(send, 100)
    res.once('close', () => clearInterval(timer))
  })
  api.get('/robot/status', (_, res) => res.json({ ...current(), observedAt: new Date().toISOString(),
    reachable: true, stale: false, batteryPercent: 86, navigationReady: false, localizationReady: true,
    hardwareEmergencyStop: 0, chargeState: 0 }))
  api.get('/system/health', (_, res) => res.json({ status: 'UP', mode: 'SIMULATION', controlEnabled: false, time: new Date().toISOString() }))
  api.get('/map/available', (_, res) => res.json([{ id, selected: true, active: true }]))
  api.get('/map/metadata', (_, res) => res.json(metadata))
  api.get('/internal/session', (_, res) => res.json({ mapping: false }))
  api.get('/patrol/schedule', (_, res) => res.json({ enabled: false, state: 'DISABLED', routeId: null }))
  api.get(['/routes', '/workbench/route-maps', '/rfid/people'], (_, res) => res.json([]))
  api.get(['/tasks/active', '/tasks/latest', '/rfid/scans/current'], (_, res) => res.sendStatus(204))
  api.get('/rfid/status', (_, res) => res.json({ online: false, status: 'OFFLINE', tags: [] }))
  api.get('/system/video', (_, res) => res.json({ enabled: false, cameras: [] }))
  api.get('/detections', (_, res) => res.json({ enabled: false, items: [], streamUrls: {}, webrtcUrls: {}, webrtcRawUrls: {} }))
  api.get('/workbench/topic-recordings', (_, res) => res.json({ available: false, topics: [], recording: null }))
  api.get('/workbench/video-recordings', (_, res) => res.json({ available: false, streams: [], recording: null }))
  api.use((_, res) => res.status(404).json({ error: '该接口未提供本地模拟数据' }))
  return app
}
