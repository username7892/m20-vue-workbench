import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import express from 'express'
import { createM20WorkspaceProxy } from './m20WorkspaceProxy.js'

async function listen(t, handler) {
  const server = createServer(handler).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    return new Promise(resolve => server.close(resolve))
  })
  return 'http://127.0.0.1:' + server.address().port
}

function workspace(upstream) {
  const app = express()
  app.use('/api/m20', createM20WorkspaceProxy(upstream, 'platform-test-token'))
  app.use(express.json())
  app.post('/api/native', (req, res) => res.json(req.body))
  return app
}

async function jsonRequest(base, path, method, body, headers = {}) {
  return fetch(base + path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...headers }
  })
}

test('limits workspace paths and map operations before forwarding', async t => {
  let upstreamCalls = 0
  const upstream = await listen(t, async (req, res) => {
    upstreamCalls++
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    res.writeHead(409, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      path: req.url, body: JSON.parse(Buffer.concat(chunks).toString()), authorization: req.headers.authorization
    }))
  })
  const base = await listen(t, workspace(upstream))

  assert.equal((await fetch(base + '/api/m20/personnel')).status, 404)
  assert.equal((await fetch(base + '/api/m20/tasks/latest')).status, 404)
  assert.equal((await fetch(base + '/api/m20/%2E%2E%3Bx/routes')).status, 400)
  const methodRejected = await fetch(base + '/api/m20/routes/route-1', { method: 'DELETE' })
  assert.equal(methodRejected.status, 405)
  assert.equal(methodRejected.headers.get('allow'), 'PUT')
  assert.equal((await jsonRequest(base, '/api/m20/internal/operations', 'POST', { operation: 'DELETE' })).status, 400)
  assert.equal(upstreamCalls, 0)

  const body = { operation: 'RELOCATE', mapId: 'factory', x: 1, y: 2, z: 0, yaw: -0.4 }
  const allowed = await jsonRequest(base, '/api/m20/internal/operations?context=workbench', 'POST', body, {
    authorization: 'Bearer m20-test-token'
  })
  assert.equal(allowed.status, 409)
  assert.deepEqual(await allowed.json(), {
    path: '/api/internal/operations?context=workbench', body, authorization: 'Bearer m20-test-token'
  })
  assert.equal(upstreamCalls, 1)

  const native = await jsonRequest(base, '/api/native', 'POST', { provider: 'ros' })
  assert.deepEqual(await native.json(), { provider: 'ros' })
})

test('preserves task status and idempotency and rewrites created resource URL', async t => {
  const id = '11223344-5566-7788-99aa-bbccddeeff00'
  const upstream = await listen(t, async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    res.writeHead(201, { 'Content-Type': 'application/json', Location: upstream + '/api/tasks/' + id })
    res.end(JSON.stringify({
      path: req.url, body: JSON.parse(Buffer.concat(chunks).toString()),
      key: req.headers['idempotency-key'], authorization: req.headers.authorization
    }))
  })
  const base = await listen(t, workspace(upstream))
  const body = { routeId: 'route-1', mode: 'PATROL', siteConfirmed: true }
  const result = await jsonRequest(base, '/api/m20/tasks', 'POST', body, {
    'Idempotency-Key': 'operation-test-key', authorization: 'Bearer platform-test-token'
  })
  assert.equal(result.status, 201)
  assert.equal(result.headers.get('location'), '/api/m20/tasks/' + id)
  assert.deepEqual(await result.json(), { path: '/api/tasks', body, key: 'operation-test-key' })
})

test('streams MJPEG and closes the upstream when the browser leaves', { timeout: 5000 }, async t => {
  const frame = '--frame\r\nContent-Type: image/jpeg\r\n\r\nfake-frame\r\n'
  let upstreamClosed
  const closed = new Promise(resolve => { upstreamClosed = resolve })
  const upstream = await listen(t, (req, res) => {
    assert.equal(req.url, '/api/detection/lowlight/video?camera=front')
    res.on('close', upstreamClosed)
    res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace;boundary=frame' })
    res.write(frame)
  })
  const base = await listen(t, workspace(upstream))
  const response = await fetch(base + '/api/m20/detection/lowlight/video?camera=front')
  assert.equal(response.headers.get('content-type'), 'multipart/x-mixed-replace;boundary=frame')
  const reader = response.body.getReader()
  assert.equal(Buffer.from((await reader.read()).value).toString(), frame)
  await reader.cancel()
  await closed
})

test('returns a clear unavailable status when the M20 origin is not configured', async t => {
  const base = await listen(t, workspace())
  assert.equal((await fetch(base + '/api/m20/system/health')).status, 503)
})
