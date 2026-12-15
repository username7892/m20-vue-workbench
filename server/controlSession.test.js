import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'

// Run the browser's TypeScript implementation in memory with no deployment
// environment, server, or robot connection.
async function storeFactory(features) {
  const built = await build({
    configFile: false, envFile: false, logLevel: 'silent',
    build: { write: false, lib: { entry: 'src/m20-console/store.ts', formats: ['es'] } },
    define: {
      'import.meta.env.VITE_M20_DEVICE_ID': '"isolated-m20"',
      'import.meta.env.VITE_M20_BACKEND_ID': '"isolated-api"',
      'import.meta.env.VITE_M20_DEVICE_VERSION': '"unit-v2"',
      'import.meta.env.VITE_M20_BACKEND_VERSION': '"0.1.0-SNAPSHOT"',
      'import.meta.env.VITE_M20_VERIFIED': JSON.stringify(features),
    },
  })
  const code = (Array.isArray(built) ? built[0] : built).output[0].code
  return (await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))).createConsoleStore
}
const createStore = await storeFactory('posture,charge,schedule')
const unverifiedStore = await storeFactory('')
const reply = value => value === null ? new Response(null, { status: 204 }) : Response.json(value)
const route = { id: 'R', version: 2, points: [{ mapId: 5 }] }
const binding = { routeId: 'R', routeVersion: 2, mapKey: 'A', mapRevision: 'rev-A' }
const options = { routeVersion: 2, mapKey: 'A', mapRevision: 'rev-A', dockCoordinateRevision: 4 }
const dock = { mapKey: 'A', mapId: 5, revision: 4 }
function fixture(t) {
  const storage = new Map(), requests = [], started = []
  const read = {
    '/api/system/health': { time: new Date().toISOString(), status: 'UP', controlEnabled: true },
    '/api/robot/status': { observedAt: new Date().toISOString(), reachable: true, stale: false, localizationReady: true, navigationReady: true, hardwareEmergencyStop: 0, chargeState: 0 },
    '/api/map/available': [{ id: 'A', active: true, selected: true }],
    '/api/internal/session': { mapping: false },
    '/api/patrol/schedule': { enabled: false, state: 'DISABLED' },
    '/api/tasks/active': null,
    '/api/routes': [route],
    '/api/workbench/route-maps': [binding],
  }
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  const oldFetch = globalThis.fetch
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  } })
  const api = {
    read, requests, storage,
    writes: () => requests.filter(entry => entry.method !== 'GET'),
    async open(create = createStore) {
      const store = create({ mapControlsOnly: true })
      started.push(store)
      await store.refresh()
      return store
    },
    handle: () => undefined,
  }
  globalThis.fetch = async (url, init = {}) => {
    const entry = { url, method: init.method || 'GET', body: init.body && JSON.parse(init.body), headers: init.headers }
    requests.push(entry)
    const response = await api.handle(entry)
    if (response) return response
    if (entry.method !== 'GET') throw new Error('Simulated response loss at ' + url)
    return reply(read[url] ?? null)
  }
  t.after(() => {
    started.forEach(store => store.stop())
    globalThis.fetch = oldFetch
    if (oldStorage) Object.defineProperty(globalThis, 'sessionStorage', oldStorage)
    else delete globalThis.sessionStorage
  })
  return api
}

test('scope changes invalidate old checks and force a fresh batch after preflight', async t => {
  const api = fixture(t)
  const store = await api.open()
  const hold = Promise.withResolvers()
  let count = 0
  api.handle = e => { if (e.url === '/api/robot/status' && ++count === 1) return hold.promise }
  const first = store.refresh()
  const followup = store.refreshFresh()
  assert.equal(count, 1)
  hold.resolve(reply({ reachable: false }))
  await Promise.all([first, followup])
  assert.equal(count, 2)
  assert.equal(store.robot.data.reachable, true)
  for (const backBeforeRead of [false, true]) {
    const valid = store.beginOperation()
    const preflight = Promise.withResolvers()
    const run = preflight.promise.then(() => valid() && store.mapOperation('START', undefined, 'ignored'))
    store.setScope('paused')
    assert.ok(store.robot.stale)
    if (backBeforeRead) store.setScope('map')
    preflight.resolve(true)
    await run
    if (!backBeforeRead) store.setScope('map')
    await store.refresh()
    assert.equal(valid(), false)
    assert.equal(store.robot.stale, false)
  }
  assert.equal(api.writes().length, 0)
  store.setScope('full')
  await store.refresh()
  assert.equal(api.requests.filter(e => e.url === '/api/system/video').length, 1)
})

test('software stop preempts pending checks and uses an independent request lock', async t => {
  const api = fixture(t)
  const store = await api.open()
  const hold = Promise.withResolvers()
  api.handle = e => e.method === 'POST' ? hold.promise : undefined
  const valid = store.beginOperation()
  store.task.accept({ id: 'running', status: 'RUNNING' })
  store.busy = true
  const write = store.softStop()
  assert.ok(store.stopState.pending)
  assert.equal(valid(), false)
  store.setScope('full')
  await store.softStop()
  assert.deepEqual(api.writes().map(e => e.body), [{ action: 'SOFT_STOP' }])
  assert.equal(api.writes()[0].headers.get('X-Request-Id'), store.stopState.lastRequest)
  hold.resolve(reply({ accepted: true }))
  await write
  assert.match(store.stopState.message, /已接受/)
  assert.equal(valid(), false)
  api.handle = e => e.method === 'POST' ? reply({ accepted: false, rawErrorCode: 'REJECTED' }) : undefined
  await store.softStop()
  assert.match(store.stopState.error, /REJECTED/)
  api.handle = () => undefined
  await store.softStop()
  assert.match((await api.open()).stopState.error, /未知/)
})

test('posture checks share a write lock and restore uncertain actions without resending', async t => {
  const api = fixture(t)
  const store = await api.open()
  const hold = Promise.withResolvers()
  api.handle = e => e.method === 'POST' ? hold.promise : undefined
  await store.directAction('STAND_UP', false)
  store.setPicking(true)
  await store.directAction('LIE_DOWN', true)
  store.setPicking(false)
  assert.equal(api.writes().length, 0)
  const write = store.directAction('STAND_UP', true)
  await store.directAction('LIE_DOWN', true)
  assert.equal(api.writes().length, 1)
  store.setScope('paused')
  hold.reject(new Error('response lost'))
  await write
  const reloaded = await api.open()
  assert.equal(reloaded.directOperation.kind, 'STAND_UP')
  assert.equal(reloaded.directOperation.uncertain, true)
  assert.ok(reloaded.releaseDirect(true))
  assert.equal(api.writes().length, 1)
})

test('unverified features and incomplete schedule block related submissions', async t => {
  const api = fixture(t)
  const unknown = await api.open(unverifiedStore)
  unknown.dockPreview = dock
  await unknown.launch('R', 'CHARGE', true, false, options)
  await unknown.directAction('STAND_UP', true)
  assert.match(unknown.chargeBlock(), /未验证/)
  assert.match(unknown.configurationBlock(true), /未验证/)
  const store = await api.open()
  store.schedule.accept({ enabled: false })
  await store.launch('R', 'PATROL', true, false, options)
  await store.directAction('STAND_UP', true)
  assert.ok(store.postureBlock())
  assert.equal(api.writes().length, 0)
})

test('charge response loss retains original identity and payload across read-only reviews and restart', async t => {
  const api = fixture(t)
  const store = await api.open()
  let created = 0
  api.handle = e => {
    if (e.method === 'POST') { created++; throw new Error('response lost after commit') }
  }
  store.dockPreview = { ...dock, revision: 3 }
  await store.launch('R', 'CHARGE', true, false, options)
  store.dockPreview = { ...dock, mapId: 6 }
  await store.launch('R', 'CHARGE', true, false, options)
  assert.equal(api.writes().length, 0)
  store.dockPreview = dock
  await store.launch('R', 'CHARGE', true, false, options)
  const receipt = JSON.parse(api.storage.get('m20-v2-pending-launch'))
  assert.equal(receipt.deviceId, 'isolated-m20')
  assert.equal(receipt.backendId, 'isolated-api')
  assert.equal(receipt.deviceVersion, 'unit-v2')
  assert.equal(receipt.backendVersion, '0.1.0-SNAPSHOT')
  assert.equal(receipt.dockMapId, 5)
  assert.equal(receipt.key, api.writes()[0].headers.get('Idempotency-Key'))
  assert.deepEqual(receipt.request, api.writes()[0].body)
  assert.equal(receipt.request.mode, 'CHARGE')
  assert.equal(receipt.request.routeVersion, 2)
  assert.equal(receipt.request.dockMapKey, 'A')
  assert.equal(receipt.request.dockCoordinateRevision, 4)
  const reloaded = await api.open()
  await reloaded.checkLaunch(receipt.key)
  api.read['/api/tasks/active'] = { id: 'unrelated', route, status: 'RUNNING' }
  await reloaded.checkLaunch(receipt.key)
  api.read['/api/tasks/active'] = null
  for (const change of [
    () => { reloaded.dockPreview = { ...dock, revision: 9 } },
    () => { reloaded.maps.accept([{ id: 'B', active: true }]) },
    () => { reloaded.routes.accept([{ ...route, version: 3 }]) },
  ]) {
    change()
    await reloaded.retryLaunch()
    await reloaded.checkLaunch(receipt.key)
    await reloaded.launch('R', 'PATROL', true, false, options)
    assert.equal(reloaded.pendingLaunch.key, receipt.key)
  }
  assert.equal(api.writes().length, 1)
  assert.equal(created, 1)
  assert.ok(await reloaded.dismissLaunch(receipt.key, true))
  assert.equal(api.writes().length, 1)
})

test('binding readback must match the new version and be unique', async t => {
  const api = fixture(t)
  api.read['/api/workbench/route-maps'] = [{ ...binding, routeVersion: 1 }]
  const store = await api.open()
  await store.launch('R', 'PATROL', true, true, options)
  assert.equal(api.writes().length, 0)
  api.handle = e => e.method === 'PUT' ? reply(binding) : undefined
  await assert.rejects(store.bindRouteMap(route, 'A', 'rev-A'), /地图绑定尚未同步/)
  assert.ok(store.configuration.uncertain)
  assert.ok(store.confirmConfigurationRead(true))
  api.read['/api/workbench/route-maps'] = [binding]
  await store.bindRouteMap(route, 'A', 'rev-A')
  store.routeMaps.accept([binding, binding])
  await store.launch('R', 'PATROL', true, true, options)
  assert.deepEqual(api.writes().map(e => e.method), ['PUT', 'PUT'])
})

test('map switch survives reload and cannot be dismissed as an ordinary direct action', async t => {
  const api = fixture(t)
  api.storage.set('m20-workbench-map-switch', JSON.stringify({ id: 'B', requestedAt: Date.now() }))
  const store = await api.open()
  assert.equal(store.trackedMapSwitch(), 'B')
  assert.equal(api.storage.get('m20-v2-direct-pending'), 'WORKBENCH_MAP_SWITCH:B')
  assert.equal(store.releaseDirect(true), false)
  assert.equal(store.resolveMapSwitch('A'), false)
  assert.equal(api.writes().length, 0)
})

test('uncertain settings require a matching read and explicit release', async t => {
  const api = fixture(t)
  const store = await api.open()
  await store.writeSettings('rfid', { enabled: true })
  const reloaded = await api.open()
  assert.ok(reloaded.settingsOperation.uncertain)
  assert.equal(reloaded.releaseSettings(true), false)
  reloaded.confirmSettingsRead('rfid', { enabled: true, serverManaged: false }, reloaded.settingsOperation.version)
  assert.ok(reloaded.settingsOperation.uncertain)
  assert.equal(reloaded.releaseSettings(true), true)
  reloaded.rfidConnection.accept({online:true, job:null})
  await reloaded.writeSettings('scan')
  const other = await api.open()
  other.confirmSettingsRead('scan', { online: true, job: null }, other.settingsOperation.version)
  assert.ok(other.settingsOperation.uncertain)
  assert.equal(other.releaseUncertainScan(true), true)
  assert.equal(api.writes().length, 2)
})

test('two local clients report an isolated backend conflict and retain the rejected action feedback', async t => {
  const api = fixture(t)
  const first = await api.open()
  const second = await api.open()
  const response = Promise.withResolvers()
  let occupied = false
  api.handle = e => {
    if (e.method !== 'POST') return
    if (occupied) return Response.json({ error: '设备正在执行其他任务' }, { status: 409 })
    occupied = true
    return response.promise
  }
  const launch = first.launch('R', 'PATROL', true, true, options)
  const valid = second.beginOperation()
  await second.directAction('LIE_DOWN', true)
  assert.match(second.directOperation.error, /HTTP 409.*其他任务/)
  assert.equal(valid(), false)
  response.resolve(reply({ id: 'one', status: 'RUNNING', route }))
  await launch
  assert.deepEqual(api.writes().map(e => e.url), ['/api/tasks', '/api/robot/actions'])
  assert.equal(first.pendingLaunch, null)
})

test('unassociated conflict and legacy pending records never trigger a new launch', async t => {
  const api = fixture(t)
  const store = await api.open()
  const key = 'm20-v2-pending-launch'
  api.handle = e => e.method === 'POST' ? Response.json({ error: '未知关联冲突' }, { status: 409 }) : undefined
  await store.launch('R', 'PATROL', true, true, options)
  assert.ok(store.pendingLaunch)
  await store.retryLaunch()
  assert.equal(api.writes().length, 1)
  for (const old of ['broken-json', JSON.stringify({ key: 'old', mode: 'CHARGE', routeId: 'R' })]) {
    api.storage.set(key, old)
    const reloaded = await api.open()
    await reloaded.retryLaunch()
    await reloaded.checkLaunch(reloaded.pendingLaunch.key)
    await reloaded.launch('R', 'PATROL', true, true, options)
    assert.equal(api.storage.get(key), old)
    assert.equal(api.writes().length, 1)
  }
})

test('a different deployment version cannot clear an unresolved launch or resend it', async t => {
  const api = fixture(t)
  const key = 'm20-v2-pending-launch'
  const old = { routeId: 'R', mode: 'PATROL', key: 'previous', backendId: 'isolated-api',
    deviceId: 'isolated-m20', backendVersion: '0.1.0-SNAPSHOT', deviceVersion: 'unit-v1' }
  api.storage.set(key, JSON.stringify(old))
  const store = await api.open()
  assert.equal(store.launchTargetChanged(), true)
  assert.equal(await store.checkLaunch(old.key), null)
  assert.equal(await store.dismissLaunch(old.key, true), false)
  assert.equal(api.storage.get(key), JSON.stringify(old))
  assert.deepEqual(api.writes(), [])
})
