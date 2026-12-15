import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { setImmediate as tick } from 'node:timers/promises'
import { nextTick } from 'vue'
import { host, loadApp, renderer, flatten, content, memoryStorage } from './vueHost.js'

test('map grid waits for paired reads and both image loads, revalidates pose after confirmation', async t => {
  const location = new URL('https://test.invalid/?view=maps')
  const update = (_, __, url) => { location.href = url }
  const window = Object.assign(new EventTarget(), {
    location, scrollTo() {}, confirm: () => false, setInterval, clearInterval, setTimeout, clearTimeout,
    matchMedia: () => new EventTarget(), history: { pushState: update, replaceState: update },
  })
  const metadata = { width: 400, height: 300, resolution: 1, originX: 0, originY: 0, originYaw: 0, observedAt: 't1' }
  const catalog = { activeId: 'A', maps: ['A', 'B', 'C'] }
  const reads = {
    '/api/system/health': { time: new Date().toISOString(), status: 'UP', controlEnabled: true },
    '/api/robot/status': { observedAt: new Date().toISOString(), reachable: true, stale: false, localizationReady: true, x: 2, y: 3, yaw: 0 },
    '/api/internal/session': { mapping: false },
    '/api/patrol/schedule': { enabled: false, state: 'DISABLED' },
    '/api/workbench/maps': catalog,
    '/api/map/metadata': metadata,
    '/api/routes': [], '/api/workbench/route-maps': [],
  }
  let selected = ['A']
  let pendingMetadata
  const writes = [], calls = []
  const globals = {
    location, window, sessionStorage: memoryStorage(), localStorage: memoryStorage(),
    document: Object.assign(new EventTarget(), { documentElement: host('html'), querySelector: () => null }),
    EventSource: class { close() {} }, ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    fetch: async (path, init = {}) => {
      calls.push(path)
      if (init.method && init.method !== 'GET') {
        writes.push({ path, body: JSON.parse(init.body) })
        return Response.json({ accepted: true, operation: 'RELOCATE', mapping: false })
      }
      if (path === '/api/tasks/active') return new Response(null, { status: 204 })
      if (path === '/api/map/available') return Response.json(catalog.maps.map(id => ({ id, selected: selected.includes(id), active: id === 'A' })))
      if (path === '/api/map/metadata') await pendingMetadata
      if (Object.hasOwn(reads, path)) return Response.json(reads[path])
      return Response.json({ error: '隔离测试' }, { status: 503 })
    },
  }
  const original = Object.getOwnPropertyDescriptors(globalThis)
  Object.assign(globalThis, globals)
  let app
  t.after(() => {
    app?.unmount()
    for (const key of Object.keys(globals)) {
      if (original[key]) Object.defineProperty(globalThis, key, original[key])
      else delete globalThis[key]
    }
  })
  app = renderer.createApp(await loadApp())
  const root = host('root')
  const get = id => flatten(root).find(node => node.props['data-testid'] === id)
  const probe = () => get('pose-map-image')
  const layer = () => get('pose-map-layer')
  const heading = () => content(get('grid-heading'))
  async function refresh() {
    get('map-refresh').props.onClick()
    await tick()
  }
  function load(node, width = 400) {
    node.getAttribute = key => node.props[key]
    Object.assign(node, { naturalWidth: width, naturalHeight: 300 })
    node.props.onLoad({ type: 'load', target: node })
  }
  app.mount(root)
  await tick()
  load(probe())
  await nextTick()
  assert.doesNotMatch(heading(), /· A/)
  assert.equal(get('pose-mode').props.disabled, true)
  load(layer())
  await nextTick()
  assert.match(heading(), /· A/)
  assert.match(content(root), /机器人上报位置/)
  assert.equal(get('pose-mode').props.disabled, false)

  // A selection arriving before metadata must not reuse the previous image.
  const gate = Promise.withResolvers()
  pendingMetadata = gate.promise
  selected = ['B']
  await refresh()
  assert.equal(probe(), undefined)
  assert.doesNotMatch(heading(), /· B/)
  gate.resolve()
  await tick()
  const old = probe(), oldLayer = layer()
  selected = ['C']
  await refresh()
  selected = ['B']
  await refresh()
  assert.notEqual(probe(), old)
  load(old)
  load(oldLayer)
  await nextTick()
  assert.doesNotMatch(heading(), /· B/)
  load(probe(), 401)
  await nextTick()
  assert.match(content(root), /尺寸与元数据不一致/)
  get('grid-reload').props.onClick()
  await nextTick()
  const failed = layer()
  load(probe())
  failed.getAttribute = key => failed.props[key]
  failed.props.onError({ type: 'error', target: failed })
  await nextTick()
  assert.match(content(root), /B 栅格加载失败/)
  get('grid-reload').props.onClick()
  await nextTick()
  load(layer())
  load(probe())
  failed.props.onError({ type: 'error', target: failed })
  await nextTick()
  assert.match(heading(), /· B/)
  assert.equal(get('pose-mode').props.disabled, true)
  assert.doesNotMatch(content(root), /机器人上报位置/)
  selected = ['A', 'B']
  await refresh()
  assert.equal(probe(), undefined)
  assert.match(content(root), /多个选中项/)
  selected = ['A']
  await refresh()
  load(probe())
  load(layer())
  await nextTick()
  async function edit() {
    get('pose-mode').props.onClick()
    await nextTick()
    const fill = flatten(root).find(node => node.tagName === 'BUTTON' && content(node).startsWith('填入上报位姿'))
    fill.props.onClick()
    await nextTick()
    assert.equal(get('pose-submit').props.disabled, false)
  }
  const submit = () => get('pose-submit').parent.parent.props.onSubmit({ preventDefault() {} })
  await edit()
  calls.length = 0
  submit()
  await tick()
  assert.deepEqual(calls, [], '取消重定位不提交或重读')
  window.confirm = () => { catalog.activeId = 'B'; return true }
  calls.length = 0
  submit()
  await tick()
  assert.ok(calls.includes('/api/map/available') && calls.includes('/api/workbench/maps'))
  assert.equal(get('pose-mode').props.disabled, true)
  assert.equal(get('pose-submit'), undefined)
  assert.doesNotMatch(content(root), /机器人上报位置/)
  catalog.activeId = 'A'
  await refresh()
  assert.equal(get('pose-submit'), undefined)
  await edit()
  window.confirm = () => { metadata.observedAt = 't2'; return true }
  submit()
  await tick()
  assert.equal(get('pose-submit'), undefined)
  assert.deepEqual(writes, [])
  load(probe())
  load(layer())
  await nextTick()
  await edit()
  window.confirm = message => message.includes('地图：A')
  submit()
  submit()
  await tick()
  assert.deepEqual(writes.map(w => [w.path, w.body.operation, w.body.mapId]), [['/api/internal/operations', 'RELOCATE', 'A']])

  const leaving = Promise.withResolvers()
  pendingMetadata = leaving.promise
  submit()
  await tick()
  assert.equal(get('pose-submit').props.disabled, true)
  location.search = '?view=records'
  window.dispatchEvent(new Event('popstate'))
  await tick()
  leaving.resolve()
  await tick()
  assert.equal(writes.length, 1, '离开地图页后完成的重读不可提交旧位姿')
})
