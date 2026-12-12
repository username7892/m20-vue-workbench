import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { setImmediate as tick } from 'node:timers/promises'
import { nextTick } from 'vue'
import { host, loadApp, renderer, flatten, content, memoryStorage } from './vueHost.js'

// Check hidden DOM, accessibility attributes and titles as well as visible text.
function assertAnonymous(node) {
  const attrs = Object.values(node.props).filter(value => typeof value === 'string')
  assert.doesNotMatch([node.text, ...attrs].join(' '), /示例姓名|ABCE0F|DEFE0F|旧账号|CAFE0F/)
  node.children.forEach(assertAnonymous)
}

async function mount(t) {
  const location = new URL('https://test.invalid/?view=overview')
  const update = (_, __, url) => { location.href = url }
  const window = Object.assign(new EventTarget(), {
    location, setInterval, clearInterval, setTimeout, clearTimeout, scrollTo() {},
    matchMedia: () => new EventTarget(), history: { pushState: update, replaceState: update },
  })
  const now = new Date().toISOString()
  const item = { id: '1', camera: 'front', observedAt: now, receivedAt: now, safetyStatus: 'HELMET' }
  const detections = { enabled: true, localizationReady: true, updatedAt: now, ttlSeconds: 60, items: [item] }
  const reading = {
    online: true, status: 'TAG_FOUND', receivedAt: now, epc: 'ABCE0F',
    matchStatus: 'REGISTERED', person: { active: true, name: '示例姓名' },
  }
  const connection = { online: true, job: { id: 'scan-id', state: 'RUNNING' } }
  const reads = { '/api/detections': detections, '/api/rfid/status': reading, '/api/rfid/scans/current': connection }
  const writes = []
  const calls = []
  const globals = {
    location, window, sessionStorage: memoryStorage(), localStorage: memoryStorage(),
    document: Object.assign(new EventTarget(), { documentElement: host('html'), querySelector: () => null }),
    EventSource: class { close() {} }, ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    fetch: async (path, init = {}) => {
      calls.push(path)
      if (init.method && init.method !== 'GET') writes.push(path)
      const value = await reads[path]
      if (value instanceof Response) return value.clone()
      return value ? Response.json(value) : Response.json({ error: '隔离测试' }, { status: 503 })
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
  const byId = id => flatten(root).find(node => node.props['data-testid'] === id)
  const text = id => content(byId(id))
  async function refresh() {
    flatten(root).find(node => node.tagName === 'BUTTON' && /^刷新(设备|读卡)?状态$/.test(content(node))).props.onClick()
    await tick()
  }
  async function open(view) {
    location.search = 'view=' + view + '&from=2025-01-01&to=2025-01-02'
    window.dispatchEvent(new Event('popstate'))
    await tick()
  }
  app.mount(root)
  await tick()
  return { root, now, item, reading, connection, detections, reads, calls, writes, byId, text, open, refresh }
}

test('overview keeps current alerts and anonymous RFID exceptions visible independently of history and acknowledgment', async t => {
  const { root, now, item, reading, connection, detections, reads, calls, writes, byId, text, open, refresh } = await mount(t)
  assert.match(content(root), /实时状态/)
  assert.match(text('rfid-current'), /已登记/)
  assert.match(text('rfid-connection'), /扫描 RUNNING/)
  assertAnonymous(root)
  byId('status-details').props.onClick()
  await nextTick()
  assert.match(text('rfid-current'), /最新读取.*已登记/)
  assertAnonymous(root)
  byId('status-details').props.onClick()
  await nextTick()

  item.safetyStatus = 'NO_HELMET'
  reading.matchStatus = 'UNKNOWN'
  reading.observedAt = new Date(Date.parse(now) - 180000).toISOString()
  await refresh()
  assert.match(text('rfid-current'), /登记状态未知/)
  assert.match(text('rfid-current'), /设备时间偏差或上传延迟/)
  assert.doesNotMatch(text('rfid-current'), /ABCE0F/)
  assert.match(text('helmet-current'), /未戴安全帽/)
  assert.match(text('helmet-alert'), /待确认/)
  await open('alerts')
  assert.equal(byId('status-details').props['aria-expanded'], false)
  assert.match(content(root), /实时状态不受查询日期影响/)
  assert.match(text('helmet-alert'), /待确认/)
  assert.match(text('helmet-current'), /未戴安全帽/)
  assert.match(text('rfid-current'), /登记状态未知/)
  byId('status-details').props.onClick()
  await nextTick()
  assert.equal(byId('status-details').props['aria-expanded'], true)
  assert.match(content(root), /实时状态不受查询日期影响/)
  assert.match(text('rfid-current'), /最新批次.*E0F 去重 1 个/)
  assert.match(text('rfid-current'), /设备时间偏差或上传延迟/)
  assert.match(text('rfid-current'), /登记状态未知/)
  assertAnonymous(root)
  await open('overview')
  assert.match(text('helmet-alert'), /待确认/)
  byId('helmet-ack').props.onClick()
  await nextTick()
  assert.match(text('helmet-alert'), /已确认（仅已读）/)
  assert.match(text('helmet-current'), /未戴安全帽/)
  assert.equal(byId('helmet-ack'), undefined)

  reading.status = 'MULTIPLE_TAGS'
  reading.tags = [{ epc: 'ABCE0F', matchStatus: 'UNREGISTERED' }, { epc: 'DEFE0F', matchStatus: 'UNKNOWN' }]
  await refresh()
  assert.match(text('rfid-current'), /多标签.*未登记.*登记状态未知/)
  assertAnonymous(root)
  assert.equal(byId('helmet-ack'), undefined)
  await open('robots')
  assert.match(content(root), /读卡.*2 条.*未登记.*登记状态未知/)
  assertAnonymous(root)
  await open('overview')
  connection.online = false
  reading.status = 'ERROR'
  detections.enabled = false
  await refresh()
  assert.match(text('rfid-current'), /读取异常/)
  assert.match(text('rfid-connection'), /手持机离线/)
  assert.match(text('helmet-current'), /检测未启用/)
  assert.match(text('helmet-alert'), /已确认（仅已读）/)

  delete reads['/api/rfid/scans/current']
  delete reads['/api/rfid/status']
  delete reads['/api/detections']
  await refresh()
  assert.match(text('helmet-current'), /检测读取失败/)
  assert.match(text('rfid-current'), /数据过期/)
  assert.match(text('rfid-connection'), /手持机连接未知/)
  assert.ok(!calls.includes('/api/rfid/people') && !calls.includes('/api/personnel-auth/me'))
  assert.deepEqual(writes, [])
})

test('the login footer and machine status stay anonymous when moving to and from a verified read session', async t => {
  const { root, item, reads, calls, writes, byId, text, open, refresh } = await mount(t)
  const me = '/api/personnel-auth/me'
  const waiting = Promise.withResolvers()
  reads[me] = waiting.promise
  item.safetyStatus = 'NO_HELMET'
  await refresh()
  await open('personnel')
  assert.match(content(root), /正在检查登录状态/)
  assertAnonymous(root)
  waiting.resolve(Response.json({}, { status: 401 }))
  await tick()
  await refresh()
  assert.match(content(root), /人员管理登录/)
  assert.match(content(root), /软件停止/)
  assert.match(text('helmet-alert'), /待确认/)
  assertAnonymous(root)
  byId('status-details').props.onClick()
  await nextTick()
  assert.match(text('rfid-current'), /已登记/)
  assertAnonymous(root)
  byId('helmet-ack').props.onClick()
  await nextTick()
  reads[me] = { username: 'demo', role: 'ADMIN' }
  reads['/api/rfid/auto-scan'] = { enabled: false, serverManaged: false }
  await open('rfid')
  assert.match(text('settings-rfid-reading'), /匿名/)
  assertAnonymous(root)
  assert.match(text('helmet-alert'), /已确认/)
  reads[me] = { username: 'demo', role: 'VIEWER', canReadRfidDetails: true }
  await refresh()
  assert.match(text('settings-rfid-reading'), /示例姓名/)
  assert.match(text('settings-rfid-reading'), /ABCE0F/)
  for (const footer of flatten(root).filter(node => node.tagName === 'FOOTER')) assertAnonymous(footer)
  reads[me] = Response.json({}, { status: 401 })
  await refresh()
  assert.match(text('settings-rfid-reading'), /匿名/)
  assertAnonymous(root)
  reads[me] = { username: 'other', role: 'REGISTRAR', canReadRfidDetails: true }
  await refresh()
  assert.match(text('settings-rfid-reading'), /ABCE0F/)
  await open('robots')
  assert.match(content(root), /读卡.*已登记/)
  assertAnonymous(root)
  assert.match(text('helmet-alert'), /已确认/)
  assert.ok(!calls.includes('/api/rfid/people'))
  assert.deepEqual(writes, [])
})

test('the three review footers share session alerts but reset expansion and keep critical reports visible', async t => {
  const { root, item, connection, detections, calls, writes, byId, text, open, refresh } = await mount(t)
  const at = offset => new Date(Date.now() + offset).toISOString()
  const report = (camera, stamp) => ({ ...item, camera, receivedAt: stamp, observedAt: stamp, safetyStatus: 'NO_HELMET' })
  const expand = async () => {
    assert.equal(byId('status-details').props['aria-expanded'], false)
    byId('status-details').props.onClick()
    await nextTick()
    assert.equal(byId('status-details').props['aria-expanded'], true)
  }
  connection.job = null
  await refresh()
  await open('records')
  assert.equal(byId('helmet-current'), undefined)
  assert.equal(byId('helmet-alert'), undefined)
  assert.equal(byId('rfid-current'), undefined)
  await expand()
  assert.match(text('helmet-current'), /已戴帽/)
  assert.match(text('rfid-connection'), /手持机在线/)
  await open('alerts')
  assert.equal(byId('status-details').props['aria-expanded'], false)
  assert.match(content(root), /实时状态不受查询日期影响/)

  detections.items = [report('rear', at(3600000))]
  await refresh()
  assert.match(text('helmet-current'), /时间待核对.*未戴帽上报待核对/)
  assert.equal(byId('helmet-ack'), undefined)
  const same = at(-8000)
  const front = report('front', same)
  const rear = report('rear', same)
  detections.items = [rear, null, front]
  await refresh()
  assert.match(text('helmet-current'), /前摄、后摄未戴安全帽 2 个目标.*部分目标数据不完整/)
  assert.match(text('helmet-alert'), /待确认.*前摄.*服务端接收.*同时间 2 条，展示 1 条/)
  const firstAck = byId('helmet-ack').props.onClick
  firstAck()
  await nextTick()
  detections.items = [front, rear]
  await refresh()
  assert.match(text('helmet-alert'), /已确认.*前摄/)
  assert.match(text('helmet-current'), /未戴安全帽 2 个目标/)
  assert.equal(byId('helmet-ack'), undefined)

  detections.items = [report('rear', at(-5000))]
  await refresh()
  const oldButton = byId('helmet-ack').props.onClick
  assert.match(text('helmet-alert'), /待确认.*后摄/)
  detections.items = [report('front', at(-3000))]
  await refresh()
  oldButton()
  await nextTick()
  assert.match(text('helmet-alert'), /待确认.*前摄/)
  detections.items = [rear]
  await refresh()
  assert.match(text('helmet-alert'), /待确认.*前摄.*上次上报/)
  detections.items = { camera: '示例姓名' }
  await refresh()
  assert.match(text('helmet-current'), /目标数据异常/)
  assert.ok(byId('helmet-ack'))
  await expand()
  await open('robots')
  assert.equal(byId('status-details').props['aria-expanded'], false)
  assert.match(text('helmet-alert'), /待确认.*前摄/)
  byId('helmet-ack').props.onClick()
  await nextTick()
  assert.equal(byId('helmet-alert'), undefined)
  await expand()
  assert.match(text('helmet-alert'), /已确认.*仅本次会话已读/)
  assertAnonymous(root)
  assert.deepEqual(writes, [])
  assert.ok(!calls.includes('/api/rfid/people') && !calls.includes('/api/personnel-auth/me'))
})

test('expired reports keep their original Beijing receipt and observation times and never replace a current finding', async t => {
  const { item, detections, reads, root, writes, byId, text, open, refresh } = await mount(t)
  await open('alerts')
  const receivedAt = '2024-02-29T16:00:15Z', observedAt = '2024-02-29T15:59:55Z'
  detections.enabled = false
  detections.items = [{ ...item, camera: 'rear', receivedAt, observedAt, safetyStatus: 'NO_HELMET' }]
  await refresh()
  assert.match(text('helmet-current'), /检测未启用/)
  assert.match(text('helmet-alert'), /服务端接收 2024\/03\/01 00:00:15.*上次上报已过期/)
  byId('status-details').props.onClick()
  await nextTick()
  assert.match(text('helmet-alert'), /设备观测 2024\/02\/29 23:59:55/)
  const now = new Date().toISOString()
  detections.enabled = true
  detections.detectorReady = { front: true, rear: true }
  detections.stoppedCameras = ['rear']
  detections.items = [
    { ...item, camera: 'rear', receivedAt: now, safetyStatus: 'NO_HELMET' },
    { ...item, camera: 'front', receivedAt: now, safetyStatus: 'NO_HELMET' },
  ]
  await refresh()
  assert.match(text('helmet-current'), /前摄未戴安全帽 1 个目标.*后摄已停止.*微光状态待核对/)
  assert.match(text('helmet-alert'), /待确认.*前摄/)
  reads['/api/detections'] = Response.json({ error: '示例姓名' }, { status: 503 })
  await refresh()
  assert.match(text('helmet-current'), /检测读取失败/)
  assert.match(text('helmet-alert'), /待确认.*上次上报/)
  assertAnonymous(root)
  assert.deepEqual(writes, [])
})
