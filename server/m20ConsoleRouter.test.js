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

test('forwards media and detection origins and proxies only known legacy pages', async t => {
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
  assert.equal(legacy.status, 200)
  assert.equal(await legacy.text(), '/evidence-files.html?example=1')
  const lan = await platform(t, { M20_BACKEND_URL: backend, M20_LISTEN_HOST: '172.20.21.2' })
  const lanLegacy = await fetch(`${lan}/legacy-open/internal.html?tab=map`, { redirect: 'manual' })
  assert.equal(lanLegacy.status, 200)
  assert.equal(await lanLegacy.text(), '/internal.html?tab=map')
  assert.equal(await (await fetch(origin + '/legacy-open/app.js')).text(), '/app.js')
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

test('additional GOS readings are read-only', async t => {
  const backend = await listen(t, (req, res) => res.end(req.url))
  const origin = await platform(t, { M20_BACKEND_URL: backend })
  for (const path of ['recognition-mode', 'detection-input', 'detection-execution', 'detections/diagnostics', 'detections/recording', 'rfid/recording']) {
    assert.equal(await (await fetch(origin + '/api/' + path)).text(), '/api/' + path)
    assert.equal((await fetch(origin + '/api/' + path, { method: 'POST', headers: { Origin: origin } })).status, 405)
  }
})

test('GOS camera catalogs never send browsers to the internal servers', async t => {
  const backend = await listen(t, (req, res) => res.end(JSON.stringify(req.url === '/api/system/video'
    ? { enabled: true, cameras: [{ id: 'front', playerUrl: 'http://device:8080/vendor-front.html?muted=true' }] }
    : { webrtcUrls: { rear: 'http://device:8889/camera-rear-detected', front: 'http://other.invalid/unknown' },
      webrtcRawUrls: { rear: 'http://device:8889/camera-rear/' }, streamUrls: { front: '/api/detection/front/video' } })))
  const origin = await platform(t, { M20_BACKEND_URL: backend, M20_LOWLIGHT_WEBRTC_ORIGIN: backend })
  for (const prefix of ['/api', '/api/m20']) {
    const video = await (await fetch(origin + prefix + '/system/video')).json()
    assert.deepEqual(video.cameras.map(camera => camera.playerUrl), ['/media/camera-front/?muted=true', '/media/camera-lowlight/'])
    const streams = await (await fetch(origin + prefix + '/detections')).json()
    assert.deepEqual(streams.webrtcUrls, { rear: '/media/camera-rear-detected/', front: '' })
    assert.equal(streams.webrtcRawUrls.rear, '/media/camera-rear/')
    assert.equal(streams.streamUrls.front, '/api/detection/front/video')
  }
})

test('media player and WHEP session stay on the workbench with no console credentials', async t => {
  const media = await listen(t, (req, res) => {
    if (req.headers.authorization || req.headers.cookie) return res.writeHead(403).end()
    if (req.method === 'POST') res.writeHead(201, { Location: req.url.includes('rear') ? 'http://other.invalid/' : '/camera-front/whep/session-1' })
    res.end(req.method + ' ' + req.url)
  })
  const origin = await platform(t, { M20_WEBRTC_ORIGIN: media })
  const headers = { Origin: origin, Authorization: 'Bearer test', Cookie: 'm20_media_session=private' }
  const path = origin + '/media/camera-front/'
  assert.equal(await (await fetch(path, { headers })).text(), 'GET /camera-front/')
  assert.equal(await (await fetch(path + 'reader.js')).text(), 'GET /camera-front/reader.js')
  assert.equal(await (await fetch(path + 'whep', { method: 'OPTIONS' })).text(), 'OPTIONS /camera-front/whep')
  const offer = await fetch(path + 'whep', { method: 'POST', body: 'fixture', headers })
  assert.equal(offer.status, 201)
  const session = offer.headers.get('location')
  assert.equal(session, '/media/camera-front/whep/session-1')
  for (const method of ['PATCH', 'DELETE']) {
    assert.equal(await (await fetch(origin + session, { method, headers })).text(), method + ' /camera-front/whep/session-1')
  }
  assert.equal((await fetch(origin + '/media/camera-rear/whep', { method: 'POST', headers })).status, 502)
  assert.equal((await fetch(path + 'whep', { method: 'POST', headers: { Origin: 'http://other.invalid' } })).status, 403)
  assert.equal((await fetch(path + 'whep')).status, 405)
  assert.equal((await fetch(origin + '/media/unknown/')).status, 404)
})

test('native cloud data and denial responses never use the file fallback', async t => {
  const api = await listen(t, (req, res) => {
    if (req.url.endsWith('/denied')) return res.writeHead(403).end()
    res.end(req.url)
  })
  const origin = await platform(t, { M20_BACKEND_URL: api, M20_ODOM_SSH_HOST:'test@fixture.invalid' })
  assert.equal(await (await fetch(origin+'/api/map/point-cloud/map1')).text(), '/api/map/point-cloud/map1')
  assert.equal((await fetch(origin+'/api/map/point-cloud/denied')).status, 403)
  assert.equal((await fetch(origin+'/api/map/point-cloud/map%2Fbad')).status, 400)
})

test('Jetson source status remains same-origin and separate from personnel credentials', async t => {
  const api = await listen(t, (req, res) => res.end(JSON.stringify([req.url,req.headers.cookie,req.headers.authorization])))
  const origin = await platform(t,{M20_DETECTION_URL:api})
  const status = await fetch(origin+'/api/m20-detection/source',{headers:{Authorization:'test', Cookie:'m20_detection_session=private'}})
  assert.deepEqual(await status.json(),['/source',null,null])
})
