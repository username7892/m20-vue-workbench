import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import express from 'express'
import { createM20ConsoleRouter } from './m20ConsoleRouter.js'

async function listen(t, handler) {
  const server = createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())))
  return `http://127.0.0.1:${server.address().port}`
}

async function platform(t, env) {
  const app = express()
  app.use(createM20ConsoleRouter(env))
  return listen(t, app)
}

test('retains M20 task headers, personnel sessions and form uploads', async t => {
  const backend = await listen(t, async (req, res) => {
    const body = []
    for await (const part of req) body.push(part)
    if (req.url === '/api/personnel-auth/csrf') {
      res.setHeader('Set-Cookie', 'JSESSIONID=fixture; Path=/; HttpOnly')
    }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({
      url: req.url,
      method: req.method,
      idempotency: req.headers['idempotency-key'],
      cookie: req.headers.cookie,
      csrf: req.headers['x-csrf-token'],
      type: req.headers['content-type'],
      body: Buffer.concat(body).toString()
    }))
  })
  const origin = await platform(t, { M20_BACKEND_URL: backend })
  const scan = await fetch(`${origin}/api/tasks/task-a/pause`, {
    method: 'POST', headers: { 'Idempotency-Key': 'fixture-key', Origin: origin }
  })
  assert.deepEqual(await scan.json(), { url: '/api/tasks/task-a/pause', method: 'POST', idempotency: 'fixture-key', body: '' })

  const csrf = await fetch(`${origin}/api/personnel-auth/csrf`)
  assert.equal(csrf.headers.get('set-cookie'), 'm20_console_JSESSIONID=fixture; Path=/api; HttpOnly')
  await csrf.json()
  const form = new FormData()
  form.append('file', new Blob(['synthetic file']), 'example.csv')
  const upload = await fetch(`${origin}/api/personnel/imports/preview?format=csv`, {
    method: 'POST', body: form, headers: { Origin: origin, Cookie: 'm20_console_JSESSIONID=fixture; unrelated=private', 'X-CSRF-Token': 'fixture-csrf' }
  })
  const forwarded = await upload.json()
  assert.equal(forwarded.url, '/api/personnel/imports/preview?format=csv')
  assert.equal(forwarded.cookie, 'JSESSIONID=fixture')
  assert.equal(forwarded.csrf, 'fixture-csrf')
  assert.match(forwarded.type, /^multipart\/form-data; boundary=/)
  assert.match(forwarded.body, /synthetic file/)
})

test('forwards media and detection origins and redirects only known legacy pages', async t => {
  const backend = await listen(t, (req, res) => {
    res.setHeader('Content-Type', 'multipart/x-mixed-replace; boundary=fixture')
    res.end(req.url)
  })
  const detection = await listen(t, (req, res) => res.end(`${req.method} ${req.url}`))
  const origin = await platform(t, { VITE_API_TARGET: backend, M20_DETECTION_URL: detection })
  const stream = await fetch(`${origin}/api/detection/lowlight/video?camera=front`)
  assert.equal(stream.headers.get('content-type'), 'multipart/x-mixed-replace; boundary=fixture')
  assert.equal(await stream.text(), '/api/detection/lowlight/video?camera=front')
  const preview = await fetch(`${origin}/api/m20-detection/preview`, { method: 'PUT', headers: { Origin: origin } })
  assert.equal(await preview.text(), 'PUT /preview')
  const legacy = await fetch(`${origin}/legacy-open/evidence-files.html?example=1`, { redirect: 'manual' })
  assert.equal(legacy.status, 302)
  assert.equal(legacy.headers.get('location'), `${backend}/evidence-files.html?example=1`)
  const lan = await platform(t, { M20_BACKEND_URL: backend, M20_LISTEN_HOST: '172.20.21.2' })
  const lanLegacy = await fetch(`${lan}/legacy-open/internal.html?tab=map`, { redirect: 'manual' })
  assert.equal(lanLegacy.status, 302)
  assert.equal(lanLegacy.headers.get('location'), `http://172.20.21.2:${new URL(backend).port}/internal.html?tab=map`)
  const lanApi = await fetch(`${lan}/api/system/health`)
  assert.equal(await lanApi.text(), '/api/system/health')
  const denied = await fetch(`${origin}/legacy-open//elsewhere`, { redirect: 'manual' })
  assert.equal(denied.status, 404)
})

test('reports absent configuration and rejects unrelated routes and cross-site writes', async t => {
  const origin = await platform(t, {})
  assert.equal((await fetch(`${origin}/api/system/health`)).status, 503)
  assert.equal((await fetch(`${origin}/api/m20/system/health`)).status, 503)
  assert.equal((await fetch(`${origin}/api/m20-detection/source`)).status, 503)
  assert.equal((await fetch(`${origin}/api/not-exposed`)).status, 404)
  assert.equal((await fetch(`${origin}/api/personnel/name%2Fmalformed`)).status, 400)
  assert.equal((await fetch(`${origin}/api/robot/velocity`, { method: 'PUT' })).status, 404)
  assert.equal((await fetch(`${origin}/api/m20-detection/enabled`, { method: 'PUT' })).status, 404)
  assert.equal((await fetch(`${origin}/api/tasks`, { method: 'DELETE' })).status, 405)
  const crossSiteWrite = await fetch(`${origin}/api/tasks`, { method: 'POST', headers: { Origin: 'https://invalid.example' } })
  assert.equal(crossSiteWrite.status, 403)
})
