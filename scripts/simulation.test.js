import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { gunzipSync } from 'node:zlib'
import express from 'express'
import { PCDLoader } from 'three/addons/loaders/PCDLoader.js'
import { simulationRouter } from './simulation.js'

let server, origin
before(async () => {
  server = express().use(simulationRouter()).listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
})
after(() => {
  server.close()
  server.closeAllConnections()
})

async function get(path) {
  const response = await fetch(origin + path, { signal: AbortSignal.timeout(5000) })
  assert.equal(response.status, 200, path)
  return response
}

test('local workbench and pose replay share a synthetic grid and point cloud', async () => {
  const { activeId } = await (await get('/api/workbench/maps')).json()
  const [entry] = await (await get('/pose-demo/catalog.json')).json()
  assert.equal(entry.id, activeId)
  const path = '/api/workbench/maps/' + activeId
  const grid = await (await get(path + '/grid?active=1')).json()
  assert.equal(Buffer.from(grid.pixels, 'base64').length, grid.widthCells * grid.heightCells)
  const png = Buffer.from(await (await get('/pose-demo/' + activeId + '/grid.png')).arrayBuffer())
  assert.equal(png.readUInt32BE(16), grid.widthCells)
  assert.equal(png.readUInt32BE(20), grid.heightCells)
  const cloud = new PCDLoader().parse(await (await get(path + '/cloud')).arrayBuffer())
  const xyz = cloud.geometry.getAttribute('position')
  assert.ok(xyz.count > 1000)
  const replay = gunzipSync(await (await get('/pose-demo/' + activeId + '/cloud.bin')).arrayBuffer())
  assert.equal(replay.length, xyz.count * 12)
  assert.equal(replay.readFloatLE(0), xyz.getX(0))
  cloud.geometry.dispose()
  cloud.material.dispose()
})

test('simulated odometry moves on the active map', async () => {
  const { activeId } = await (await get('/api/workbench/maps')).json()
  const stream = await get('/api/workbench/odom')
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader()
  try {
    let data = ''
    while (data.split('\n\n').length < 3) {
      const { value, done } = await reader.read()
      assert.equal(done, false)
      data += value
    }
    const [a, b] = data.split('\n\n').slice(0, 2).map(event => JSON.parse(event.slice(6)))
    assert.equal(a.mapId, activeId)
    assert.equal(a.frame, 'map')
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 0)
  } finally {
    await reader.cancel()
  }
})

test('simulation refuses writes, legacy redirects and unknown APIs', async () => {
  const health = await (await get('/api/system/health')).json()
  assert.equal(health.controlEnabled, false)
  for (const method of ['POST', 'PUT', 'DELETE']) {
    assert.equal((await fetch(origin + '/api/tasks', { method })).status, 405)
  }
  for (const path of ['/legacy-open/', '/api/unconfigured', '/local-maps/private/grid.u8']) {
    assert.equal((await fetch(origin + path, { redirect: 'manual' })).status, 404)
  }
})
