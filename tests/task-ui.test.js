// All reads and writes stay inside this in-memory device fixture.
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { setImmediate as tick } from 'node:timers/promises'
import { nextTick } from 'vue'
import { host, loadApp, renderer, flatten, content, memoryStorage } from './vueHost.js'

test('execution forms use exact bindings, verify after confirmation and preserve uncertain requests', async t => {
  const location = new URL('https://test.invalid/?view=m20-tasks&run=1&route=missing')
  const update = (_, __, url) => { location.href = url }
  const window = Object.assign(new EventTarget(), {
    location, scrollTo() {}, confirm: () => true, setInterval, clearInterval, setTimeout, clearTimeout,
    matchMedia: () => new EventTarget(), history: { pushState: update, replaceState: update },
  })
  const route = { id: 'R1', name: '试验路线', version: 2, points: [{ x: 1, y: 0, yaw: 1000, sequence: 0, mapId: 7 }] }
  const binding = { routeId: 'R1', routeVersion: 2, mapKey: 'M1', mapRevision: 'rev-1' }
  const dock = {
    chargingPose: { x: 0, y: 0, yaw: 0 }, confirmedPose: { x: 1, y: 0, z: 0, yaw: 0, mapId: 7 },
    approachPose: null, generation: 3, chargingGeneration: 3, approachGeneration: 3,
    mapKey: 'M1', revision: 8, offsetDistanceMeters: 1, source: 'CHARGING_OFFSET', requiresConfirmation: false,
  }
  const schedule = { state: 'DISABLED', enabled: false, routeId: 'R1', routeVersion: 2, intervalSeconds: 300, nextRunAt: null, lastTaskId: null, reason: null }
  const reads = {
    '/api/routes': [route],
    '/api/workbench/route-maps': [binding],
    '/api/workbench/maps': { activeId: 'M1', revisions: { M1: 'rev-1', M2: 'rev-2' }, maps: ['M1', 'M2'] },
    '/api/map/available': [{ id: 'M1', selected: true, active: true }, { id: 'M2', active: false, selected: false }],
    '/api/system/health': { time: new Date().toISOString(), status: 'UP', controlEnabled: true },
    '/api/robot/status': { observedAt: new Date().toISOString(), reachable: true, stale: false, hardwareEmergencyStop: 0, chargeState: 0, localizationReady: true, navigationReady: true },
    '/api/internal/session': { mapping: false },
    '/api/patrol/schedule': schedule,
    '/api/dock-coordinates?mapId=7': { coordinates: dock, savedApproach: null },
  }
  const writes = []
  const globals = {
    location, window, sessionStorage: memoryStorage(), localStorage: memoryStorage(),
    document: Object.assign(new EventTarget(), { documentElement: host('html'), querySelector: () => null }),
    EventSource: class { close() {} }, ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    fetch: async (path, init = {}) => {
      if (init.method && init.method !== 'GET') {
        writes.push({ path, method: init.method, body: init.body && JSON.parse(init.body), key: init.headers.get('Idempotency-Key') })
        if (path === '/api/tasks') throw Error('测试响应丢失')
        if (path === '/api/robot/actions') return Response.json({ accepted: true })
        throw Error('未预期的写入 ' + path)
      }
      if (path === '/api/tasks/active') return new Response(null, { status: 204 })
      if (Object.hasOwn(reads, path)) return Response.json(reads[path])
      return Response.json({ error: '未提供该测试接口' }, { status: 503 })
    },
  }
  const original = Object.getOwnPropertyDescriptors(globalThis)
  Object.assign(globalThis, globals)
  const root = host('root')
  const errors = []
  const App = await loadApp({ VITE_M20_VERIFIED: 'charge,schedule,posture', VITE_M20_DEVICE_ID: 'unit', VITE_M20_BACKEND_ID: 'test' })
  const app = renderer.createApp(App)
  app.config.errorHandler = error => errors.push(error)
  t.after(() => {
    app.unmount()
    for (const key of Object.keys(globals)) {
      if (original[key]) Object.defineProperty(globalThis, key, original[key])
      else delete globalThis[key]
    }
  })
  async function settle() {
    await nextTick()
    await tick()
    if (errors.length) throw errors[0]
  }
  const find = id => flatten(root).find(node => node.props['data-testid'] === id)
  async function check(id) {
    const control = find(id)
    assert.equal(control?.props.disabled, false, '应允许勾选 ' + id + ': ' + content(root))
    control.checked = true
    control.dispatchEvent(new Event('change'))
    await settle()
  }
  async function open(query) {
    location.search = 'view=m20-tasks&run=1&' + query
    window.dispatchEvent(new Event('popstate'))
    await settle()
  }
  app.mount(root)
  await settle()
  // The real-device controls use the same session as the task form.
  location.search = ''
  window.dispatchEvent(new Event('popstate'))
  await settle()
  const byLabel = label => flatten(root).find(n => n.tagName === 'BUTTON' && content(n).endsWith(label))
  const selector = flatten(root).find(n => n.tagName === 'SELECT' && n.props.id?.endsWith('-route'))
  selector.props.onChange({ target: { value: 'R1' } })
  await settle()
  byLabel('遥控').props.onClick()
  await settle()
  assert.equal(find('stand-up').props.disabled, false)
  window.confirm = () => false
  find('stand-up').props.onClick()
  await settle()
  assert.equal(writes.length, 0)
  window.confirm = () => true
  find('stand-up').props.onClick()
  find('lie-down').props.onClick()
  await settle()
  assert.deepEqual(writes.map(r => r.body.action), ['STAND_UP'])
  find('lie-down').props.onClick()
  byLabel('软件停止').props.onClick()
  await settle()
  assert.deepEqual(writes.map(r => r.body.action), ['STAND_UP', 'SOFT_STOP'])
  find('lie-down').props.onClick()
  await settle()
  assert.deepEqual(writes.map(r => r.body.action), ['STAND_UP', 'SOFT_STOP', 'LIE_DOWN'])
  byLabel('回桩充电').props.onClick()
  await settle()
  assert.equal(location.searchParams.get('mode'), 'CHARGE')
  assert.equal(location.searchParams.get('route'), 'R1')
  assert.equal(writes.length, 3)
  writes.length = 0
  await open('route=missing')
  assert.match(content(root), /指定路线不存在/)
  assert.equal(find('route-select').props.value, '')
  assert.ok(find('start-task').props.disabled)
  find('route-select').props.onChange({ target: { value: 'R1' } })
  await settle()
  assert.equal(location.searchParams.get('route'), 'R1')
  assert.equal(find('route-select').props.value, 'R1')

  // Fresh HTTP responses cannot bless a cached device measurement.
  await check('site-confirm')
  reads['/api/robot/status'].observedAt = '2024-06-17T21:49:43.843Z'
  find('start-task').props.onClick()
  await settle()
  assert.equal(writes.length, 0)
  assert.ok(find('start-task').props.disabled)
  assert.match(content(root), /设备读数已过期/)
  reads['/api/robot/status'].observedAt = new Date().toISOString()
  flatten(root).find(n => n.tagName === 'BUTTON' && content(n) === '刷新状态').props.onClick({})
  await settle()

  // Same key and route version, different map assets. Neither entry may reuse the old approval.
  await check('site-confirm')
  reads['/api/workbench/maps'].revisions.M1 = 'replacement'
  find('start-task').props.onClick()
  await settle()
  assert.ok(find('start-task').props.disabled)
  await open('panel=schedule')
  assert.ok(find('schedule-save').props.disabled && find('schedule-enable').props.disabled)
  assert.equal(writes.length, 0)
  reads['/api/workbench/maps'].revisions.M1 = 'rev-1'
  flatten(root).find(n => n.tagName === 'BUTTON' && content(n) === '刷新状态').props.onClick({})
  await settle()
  await open('route=R1')

  // A binding change during a launch cancels the confirmed request.
  await check('site-confirm')
  assert.equal(find('start-task').props.disabled, false)
  binding.routeVersion = 1
  find('start-task').props.onClick()
  await settle()
  assert.ok(find('start-task').props.disabled)
  await open('panel=schedule')
  assert.ok(find('schedule-save').props.disabled && find('schedule-enable').props.disabled)
  assert.equal(writes.length, 0)

  binding.routeVersion = 2
  await open('route=R1')
  const refresh = flatten(root).find(n => n.tagName === 'BUTTON' && content(n) === '刷新状态')
  refresh.props.onClick({})
  await settle()
  await open('panel=schedule')
  await check('schedule-site')
  assert.equal(find('schedule-enable').props.disabled, false)
  schedule.routeVersion = 1
  find('schedule-enable').props.onClick()
  await settle()
  assert.ok(find('schedule-enable').props.disabled)
  assert.equal(writes.length, 0)
  schedule.routeVersion = 2

  for (const source of ['MANUAL', 'APPROACH']) {
    dock.source = source
    await open('route=R1&mode=CHARGE')
    assert.match(content(root), /尚未验证/)
    assert.ok(find('start-task').props.disabled)
    await open('route=R1')
  }
  dock.source = 'CHARGING_OFFSET'
  await open('route=R1&mode=CHARGE')
  await check('site-confirm')
  dock.revision++
  find('start-task').props.onClick()
  await settle()
  assert.equal(writes.length, 0, '拒绝确认后发生变化的桩位版本')
  await check('site-confirm')
  find('start-task').props.onClick()
  await settle()
  assert.equal(writes.length, 1)
  assert.equal(writes[0].path, '/api/tasks')
  assert.equal(writes[0].body.mode, 'CHARGE')
  assert.equal(writes[0].body.dockCoordinateRevision, dock.revision)
  assert.equal(writes[0].body.routeVersion, route.version)
  const review = flatten(root).find(n => n.tagName === 'BUTTON' && content(n).includes('核对任务状态'))
  assert.ok(review)
  review.props.onClick()
  await settle()
  assert.equal(writes.length, 1)
  assert.equal(JSON.parse(sessionStorage.getItem('m20-v2-pending-launch')).key, writes[0].key)
})
