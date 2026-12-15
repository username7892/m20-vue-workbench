import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import { createRenderer, nextTick, reactive, ref, ssrContextKey } from 'vue'

// Load the actual SFC setup and its injected store without a socket or robot.
let server, picker, consoleKey, createConsoleStore, routesForMap, createRouteEditor, switches
const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} })
before(async () => {
  server = await createServer({
    configFile: false, plugins: [vue()], envFile: false,
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  ;({ default: picker } = await server.ssrLoadModule('/src/workbench/CurrentMapPicker.vue'))
  ;({ consoleKey, createConsoleStore } = await server.ssrLoadModule('/src/m20-console/store.ts'))
  ;({ routesForMap } = await server.ssrLoadModule('/src/m20-console/routeMaps.ts'))
  ;({ createRouteEditor } = await server.ssrLoadModule('/src/m20-console/routeEditor.ts'))
  switches = await server.ssrLoadModule('/src/workbench/workbenchMapSwitch.ts')
})
after(async () => server?.close())

const route = { id: 'R1', version: 2, name: '厂区', points: [{ x: 1, y: 2, yaw: 1000, mapId: 1 }] }
const binding = { mapKey: 'A', mapRevision: 'rev-A', routeId: route.id, routeVersion: route.version }
const catalog = { activeId: 'A', revisions: { A: 'rev-A', B: 'rev-B' }, maps: ['A', 'B'] }
const json = value => value === null ? new Response(null, { status: 204 }) : Response.json(value)

async function fixture(t, configure = () => {}, onWrite = () => {}) {
  const previous = { window: globalThis.window, fetch: globalThis.fetch, storage: globalThis.sessionStorage }
  const receipts = new Map()
  globalThis.window = { confirm: () => true }
  globalThis.sessionStorage = {
    getItem: key => receipts.get(key) ?? null,
    setItem: (key, value) => receipts.set(key, value),
    removeItem: key => receipts.delete(key),
  }
  const writes = []
  const data = {
    '/api/system/health': { time: new Date().toISOString(), status: 'UP', controlEnabled: true },
    '/api/robot/status': { observedAt: new Date().toISOString(), reachable: true, stale: false, chargeState: 0, hardwareEmergencyStop: 0,
      localizationReady: true, navigationReady: true },
    '/api/tasks/active': null,
    '/api/map/available': [{ id: 'A', active: true }, { id: 'B', active: false }],
    '/api/internal/session': { mapping: false },
    '/api/patrol/schedule': { enabled: false, state: 'DISABLED' },
    '/api/routes': [route],
    '/api/workbench/route-maps': [binding],
  }
  configure(data)
  globalThis.fetch = async (path, init) => {
    if (init.method && init.method !== 'GET') {
      writes.push([init.method, path, init.body && JSON.parse(init.body)])
      const response = await onWrite(path, init, data)
      if (response) return response
      if (path === '/api/robot/actions') return json({ accepted: true })
      if (path === '/api/internal/operations') return json({ accepted: true, mapping: false })
      if (path === '/api/tasks') return json({ id: 'T1', status: 'RUNNING', route })
      if (path === '/api/workbench/route-maps/R1') {
        data['/api/workbench/route-maps'] = [binding]
        return json(binding)
      }
      throw Error('Unexpected write ' + path)
    }
    if (!Object.hasOwn(data, path)) throw Error('Unexpected read ' + path)
    const value = data[path]
    return json(typeof value === 'function' ? await value() : value)
  }
  const store = createConsoleStore({ mapControlsOnly: true })
  const apps = new Set()
  t.after(() => {
    for (const app of apps) app.unmount()
    store.stop()
    switches.rememberMapSwitch(null)
    globalThis.fetch = previous.fetch
    globalThis.window = previous.window
    globalThis.sessionStorage = previous.storage
  })
  await store.refresh()
  function mount() {
    const liveCatalog = reactive(structuredClone(catalog))
    const app = renderer.createApp({ ...picker, render: () => null }, {
      catalog: liveCatalog, catalogReadAt: Date.now(), catalogError: '', lastPatrol: null,
      odometry: null, refreshCatalog: async () => {},
    })
    app.provide(ssrContextKey, {})
    app.provide(consoleKey, store)
    apps.add(app)
    const vm = app.mount({})
    return { vm, liveCatalog, unmount() { app.unmount(); apps.delete(app) } }
  }
  return { store, data, writes, mount }
}

test('only a single exact map and version binding makes a route executable', () => {
  const eligible = records => routesForMap([route], records, 'A', 'rev-A')
  assert.deepEqual(eligible([binding]), [route])
  for (const candidate of [[], [{ ...binding, routeVersion: 1 }], [{ ...binding, mapKey: 'B' }],
    [binding, binding], [binding, { ...binding, mapKey: 'B' }]]) assert.deepEqual(eligible(candidate), [])
})

test('the editor can repair a stale binding without rewriting the route or repeating a successful PUT', async t => {
  const { store, writes } = await fixture(t, data => {
    data['/api/workbench/route-maps'] = [{ ...binding, routeVersion: 1 }]
  })
  const editor = createRouteEditor(store, ref(catalog))
  editor.load(route)
  assert.equal(await editor.bindMap(), true, editor.state.error)
  assert.equal(await editor.bindMap(), true)
  assert.deepEqual(writes, [['PUT', '/api/workbench/route-maps/R1', { mapKey: 'A', routeVersion: 2, mapRevision: 'rev-A' }]])
  assert.deepEqual(routesForMap(store.routes.data, store.routeMaps.data, 'A', 'rev-A'), [route])
})

for (const returnToWorkbench of [false, true]) {
  test('closing the map before mapping-ready prevents writes' + (returnToWorkbench ? ' even after remount' : ''), async t => {
    const { mount, data, writes } = await fixture(t)
    const ready = Promise.withResolvers()
    let read = false
    data['/api/workbench/mapping-ready'] = () => { read = true; return ready.promise }
    const { vm, unmount } = mount()
    const check = vm.startMapping('newmap')
    assert.equal(read, true)
    unmount()
    if (returnToWorkbench) mount()
    ready.resolve({ ready: true })
    assert.equal(await check, false)
    assert.deepEqual(writes, [])
  })
}

for (const operation of ['start', 'resume']) {
  test('software stop invalidates a delayed ' + operation + ' check', { timeout: 5000 }, async t => {
    const { store, mount, data, writes } = await fixture(t, data => {
      if (operation === 'resume') data['/api/tasks/active'] = { id: 'T1', status: 'PAUSED', route }
    })
    const { vm } = mount()
    const delay = Promise.withResolvers()
    const started = Promise.withResolvers()
    data['/api/routes'] = () => { started.resolve(); return delay.promise }
    vm.patrol.selectPreflightRoute(route.id)
    const check = operation === 'resume' ? vm.patrol.act('resume') : vm.patrol.start(route.id)
    await started.promise
    await store.softStop()
    delay.resolve([route])
    await check
    assert.deepEqual(writes, [['POST', '/api/robot/actions', { action: 'SOFT_STOP' }]])
  })
}

test('a fresh binding read can block a previously confirmed route', async t => {
  const { mount, data, writes } = await fixture(t)
  const { vm } = mount()
  vm.patrol.selectPreflightRoute(route.id)
  assert.equal(vm.patrol.preflight, null)
  data['/api/workbench/route-maps'] = [{ ...binding, routeVersion: 1 }]
  await vm.patrol.start(route.id)
  assert.deepEqual(writes, [])
  assert.equal(vm.mapRoutes.length, 0)
  assert.match(vm.patrol.feedback, /路线/)
})

test('switching from either view waits for matching, fresh device and GOS reports', async t => {
  const { store, mount, data, writes } = await fixture(t)
  assert.equal(await switches.applyMapSwitch(store, 'B'), true)
  assert.equal(store.trackedMapSwitch(), 'B')
  assert.equal(store.canReleaseDirect(), false)
  const { vm, liveCatalog } = mount()
  await vm.refreshMapStatus()
  assert.equal(store.trackedMapSwitch(), 'B')
  data['/api/map/available'] = [{ id: 'B', active: true }]
  await vm.refreshMapStatus()
  assert.equal(store.trackedMapSwitch(), 'B')
  liveCatalog.activeId = 'B'
  await nextTick()
  assert.equal(store.trackedMapSwitch(), '')
  assert.equal(switches.mapSwitchRequest.value, null)
  assert.equal(writes.length, 1)
})

test('an unchanged, confirmed route starts once, using the correct map and route version', async t => {
  const { mount, writes } = await fixture(t)
  const { vm } = mount()
  vm.patrol.selectPreflightRoute(route.id)
  await Promise.all([vm.patrol.start(route.id), vm.patrol.start(route.id)])
  assert.equal(writes.length, 1)
  assert.equal(writes[0][1], '/api/tasks')
  assert.equal(writes[0][2].routeVersion, 2)
  assert.equal(writes[0][2].dockMapKey, 'A')
})

test('a stale map repair form cannot bind a newer route', async t => {
  const { store, data, writes } = await fixture(t)
  const editor = createRouteEditor(store, ref(catalog))
  editor.load(route)
  editor.state.mapKey = 'B'
  data['/api/routes'] = [{ ...route, version: 3 }]
  assert.equal(await editor.bindMap(), false)
  assert.match(editor.state.error, /路线或地图已变化/)
  assert.deepEqual(writes, [])
})

test('an unknown schedule blocks patrol and mapping without a fallback write', async t => {
  const { mount, writes } = await fixture(t, data => { data['/api/patrol/schedule'] = {} })
  const { vm } = mount()
  vm.patrol.selectPreflightRoute(route.id)
  await vm.patrol.start(route.id)
  assert.equal(await vm.startMapping('newmap'), false)
  assert.equal(vm.patrol.preflight.action, 'details')
  assert.deepEqual(writes, [])
})

test('a saved V2 route with an unsuccessful map write remains editable and cannot run after reload', async t => {
  const old = { ...route, version: 1 }
  let reject = true
  const { store, writes, data } = await fixture(t, data => {
    data['/api/routes'] = [old]
    data['/api/workbench/route-maps'] = [{ ...binding, routeVersion: 1 }]
  }, (path, _init, data) => {
    if (path === '/api/routes/R1') {
      data['/api/routes'] = [route]
      return json(route)
    }
    if (path === '/api/workbench/route-maps/R1' && reject) {
      return new Response('binding unavailable', { status: 409 })
    }
  })
  const editor = createRouteEditor(store, ref(catalog))
  editor.load(old)
  assert.equal(await editor.save(), null)
  assert.equal(editor.state.draft.version, 2)
  assert.equal(routesForMap(store.routes.data, store.routeMaps.data, 'A', 'rev-A').length, 0)
  const restored = createConsoleStore({ mapControlsOnly: true })
  t.after(() => restored.stop())
  await restored.refresh()
  assert.equal(routesForMap(restored.routes.data, restored.routeMaps.data, 'A', 'rev-A').length, 0)
  assert.equal(data['/api/workbench/route-maps'][0].routeVersion, 1)
  reject = false
  const repair = createRouteEditor(restored, ref(catalog))
  repair.load(restored.routes.data[0])
  assert.equal(await repair.bindMap(), true, repair.state.error)
  assert.equal(writes.filter(([, path]) => path === '/api/routes/R1').length, 1)
  assert.deepEqual(routesForMap(restored.routes.data, restored.routeMaps.data, 'A', 'rev-A'), [route])
})

test('a lost map-switch response survives re-entry and requires concordant readings and manual release', async t => {
  const { store, mount, data, writes } = await fixture(t, () => {}, path => {
    if (path === '/api/internal/operations') throw Error('transport disconnected')
  })
  assert.equal(await switches.applyMapSwitch(store, 'B'), false)
  switches.rememberMapSwitch({ ...switches.mapSwitchRequest.value, verificationAt: Date.now() - 16000 })
  assert.equal(store.trackedMapSwitch(), 'B')
  assert.equal(store.canReleaseDirect(), false)
  const { vm, liveCatalog } = mount()
  data['/api/map/available'] = [{ id: 'B', active: true }]
  await vm.release()
  assert.equal(store.trackedMapSwitch(), 'B')
  liveCatalog.activeId = 'B'
  await nextTick()
  assert.equal(store.trackedMapSwitch(), 'B')
  await vm.release()
  assert.equal(store.trackedMapSwitch(), '')
  assert.equal(switches.mapSwitchRequest.value, null)
  assert.equal(writes.length, 1)
})

test('missing or changed map revision blocks the old binding even under the same map key', async t => {
  for (const revision of [null, undefined, '', ' ', 'rev-2']) {
    assert.deepEqual(routesForMap([route], [binding], 'A', revision), [])
    assert.deepEqual(routesForMap([route], [{ ...binding, mapRevision: revision }], 'A', 'rev-A'), [])
  }
  const { mount, writes } = await fixture(t)
  const { vm, liveCatalog } = mount()
  vm.patrol.selectPreflightRoute(route.id)
  liveCatalog.revisions.A = 'rev-2'
  assert.equal(vm.mapRoutes.length, 0)
  assert.match(vm.routeStatus, /地图修订/)
  await vm.patrol.start(route.id)
  assert.deepEqual(writes, [])
})

for (const operation of ['start', 'resume']) {
  test(operation + ' does not reuse confirmation when the map and binding both change revision', async t => {
    const { mount, data, writes } = await fixture(t, initial => {
      if (operation === 'resume') initial['/api/tasks/active'] = { id: 'T1', status: 'PAUSED', route }
    })
    const { vm, liveCatalog } = mount()
    vm.patrol.selectPreflightRoute(route.id)
    data['/api/workbench/route-maps'] = () => {
      liveCatalog.revisions.A = 'rev-new'
      return [{ ...binding, mapRevision: 'rev-new' }]
    }
    await (operation === 'start' ? vm.patrol.start(route.id) : vm.patrol.act('resume'))
    assert.equal(liveCatalog.revisions.A, 'rev-new')
    assert.match(vm.patrol.feedback, /地图/)
    assert.deepEqual(writes, [])
  })
}

test('a legacy route cannot acquire a current revision just by saving an edit', async t => {
  const { store, writes } = await fixture(t, data => {
    data['/api/workbench/route-maps'] = [{ ...binding, mapRevision: undefined }]
  })
  const editor = createRouteEditor(store, ref(catalog))
  editor.load(route)
  window.confirm = () => false
  assert.equal(await editor.save(), null)
  assert.deepEqual(writes, [])
})

test('a map replaced while saving points leaves the saved route unbound', async t => {
  const live = ref(structuredClone(catalog))
  const { store, writes } = await fixture(t, () => {}, path => {
    if (path === '/api/routes/R1') {
      live.value.revisions.A = 'rev-B'
      return json({ ...route, version: 3 })
    }
  })
  const editor = createRouteEditor(store, live)
  editor.load(route)
  assert.equal(await editor.save(), null)
  assert.deepEqual(writes.map(write => write[1]), ['/api/routes/R1'])
  assert.match(editor.state.error, /地图修订/)
})

test('stale=false never renews an old source, including after refresh and while polling is stalled', async t => {
  const { store, data, mount, writes } = await fixture(t)
  const { vm } = mount()
  vm.patrol.selectPreflightRoute(route.id)
  assert.equal(vm.patrol.preflight, null)
  const health = data['/api/system/health']
  const robot = data['/api/robot/status']
  const old = '2024-06-17T21:49:43.843516629Z'
  for (const [sample, field, value, expected] of [
    [health, 'time', old, /服务时间已过期/],
    [robot, 'observedAt', old, /设备读数已过期/],
    [robot, 'observedAt', undefined, /观测时间未提供/],
    [health, 'time', '2026-02-30T12:00:00Z', /格式无效/],
    [health, 'time', new Date(Date.now() + 60000).toISOString(), /晚于接收/],
    [robot, 'observedAt', new Date(Date.now() + 60000).toISOString(), /晚于接收/],
    [health, 'epochMillis', 1, /时间戳不一致/],
  ]) {
    const saved = sample[field]
    sample[field] = value
    await store.refreshFresh()
    await store.refreshFresh()
    assert.match(vm.patrol.preflight.reason, expected)
    await vm.patrol.start(route.id)
    await store.launch(route.id, 'PATROL', true)
    assert.match(store.operationError, expected)
    assert.deepEqual(writes, [])
    sample[field] = saved
  }
  await store.refreshFresh()
  assert.equal(vm.patrol.preflight, null)
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + 15000)
  store.now = Date.now()
  assert.match(vm.patrol.preflight.reason, /页面未及时更新/)
  await store.softStop()
  assert.deepEqual(writes, [['POST', '/api/robot/actions', { action: 'SOFT_STOP' }]])
})

test('start and resume reject a stale observation returned after operator confirmation', async t => {
  const { store, data, mount, writes } = await fixture(t)
  const { vm } = mount()
  vm.patrol.selectPreflightRoute(route.id)
  assert.equal(vm.patrol.preflight, null)
  const robot = data['/api/robot/status']
  robot.observedAt = '2024-06-17T21:49:43.843Z'
  await vm.patrol.start(route.id)
  assert.match(vm.patrol.feedback, /过期/)
  robot.observedAt = new Date().toISOString()
  data['/api/tasks/active'] = { id: 'paused', status: 'PAUSED', route }
  await store.refreshFresh()
  assert.equal(vm.patrol.actionBlock('resume'), '')
  robot.observedAt = '2024-06-17T21:49:43.843Z'
  await vm.patrol.act('resume')
  assert.match(vm.patrol.actionBlock('resume'), /过期/)
  await store.act('paused', 'resume')
  assert.match(store.operationError, /过期/)
  assert.deepEqual(writes, [])
})

test('charging and unsupported manual approval block a launch even with a verified map binding', async t => {
  const { store, writes } = await fixture(t)
  const { chargingBlock, routeFeatureBlock } = await server.ssrLoadModule('/src/m20-console/patrolReadiness.ts')
  assert.match(chargingBlock(2), /正在充电/)
  assert.equal(chargingBlock(0), '')
  assert.ok(chargingBlock(null))
  assert.match(routeFeatureBlock({points:[{pointTask:{action:'CHARGE'}}]}, false), /回充/)
  const options = { mapKey:'A', routeVersion:2, mapRevision:'rev-A' }
  store.robot.accept({...store.robot.data,chargeState:2})
  await store.launch('R1','PATROL',true,true,options)
  assert.match(store.operationError,/正在充电/)
  store.robot.accept({...store.robot.data,chargeState:0})
  store.routes.accept([{...route,points:[{...route.points[0],pointTask:{manualApproval:true}}]}])
  await store.launch('R1','PATROL',true,true,options)
  assert.match(store.operationError,/人工确认/)
  assert.deepEqual(writes,[])
})
