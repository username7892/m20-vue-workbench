import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { build } from 'vite'
import { host, loadApp, renderer, flatten, content, memoryStorage } from './vueHost.js'

const built = await build({
  configFile: false, envFile: false, logLevel: 'silent',
  build: { write: false, lib: { entry: 'src/m20-console/rfidLatest.ts', formats: ['es'] } },
})
const code = (Array.isArray(built) ? built[0] : built).output[0].code
const { rfidReport, latestRfidTags } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
const first = '2026-12-12T16:10:00+08:00'
const second = '2026-12-12T16:11:00+08:00'
const card = (epc, receivedAt) => ({ epc, receivedAt, matchStatus: 'UNREGISTERED' })
const batch = (tags, receivedAt = second) => ({ tags, online: true, status: 'MULTIPLE_TAGS', receivedAt })
const single = { ...card('A01E0F', first), status: 'TAG_FOUND', online: true, readCount: 10 }

test('the report preserves all returned items and falls back only for a single valid top-level EPC', () => {
  for (const tags of [undefined, []]) {
    const report = rfidReport({ ...single, tags })
    assert.equal(report.rows.length, 1)
    assert.equal(report.rows[0].epc, 'A01E0F')
  }
  const report = rfidReport({
    ...single, matchStatus: 'REGISTERED', person: { name: '测试甲', active: true },
    tags: [card('A01E0F'), card('A02E0F'), card('A03ABC')],
  })
  assert.equal(report.summary, '本次返回 3 个，其中 E0F 结尾 2 个')
  assert.deepEqual(report.rows.map(row => row.note), ['计入 E0F', '计入 E0F', '非 E0F'])
  assert.ok(report.rows.every(row => row.status === '未登记' && !row.name && row.unregistered))
})

test('grouping precedes suffix filtering, with original EPC formatting preserved for authorized display', () => {
  const mixed = batch([card('A01E0F', first), card('a 02e0f'), card('A02E0F'), card('A03ABC')])
  const report = rfidReport(mixed)
  assert.equal(report.summary, '本次返回 4 条，最新批次 3 条，其中 E0F 去重后 1 个')
  assert.deepEqual(report.rows.map(row => row.rawEpc), ['A01E0F', 'a 02e0f', 'A02E0F', 'A03ABC'])
  assert.equal(report.rows[0].unregistered, false)
  assert.equal(report.rows[0].note, '较早上报')
  for (const row of report.rows.slice(1, 3)) assert.match(row.note, /同批重复，统计只计一次/)
  assert.deepEqual(latestRfidTags(mixed).map(tag => tag.epc), ['A02E0F'])
  assert.deepEqual(rfidReport(mixed), report)
  const excluded = batch([card('A01E0F', first), card('A02ABC')])
  assert.equal(rfidReport(excluded).summary, '本次返回 2 条，最新批次 1 条，其中 E0F 结尾 0 个')
  assert.deepEqual(latestRfidTags(excluded), [])
  const undated = rfidReport(batch([card('A01E0F'), card('a01e0f')], null))
  assert.match(undated.summary, /本次返回中 E0F 去重 1 个，批次时间未提供/)
  assert.ok(undated.rows.every(row => !row.unregistered))
})

test('damaged tags, missing arrays and invalid timestamps remain distinguishable from confirmed empty results', () => {
  for (const tags of [null, [], 'bad', {}, undefined]) {
    assert.match(rfidReport(batch(tags)).message, /已报告多标签，明细不完整/)
  }
  for (const epc of ['', 7, null, undefined, '***E0F']) {
    assert.match(rfidReport({ ...single, epc }).message, /明细不完整/)
    const reading = batch([card('A01E0F', first), card(epc)])
    assert.deepEqual(latestRfidTags(reading), [])
    assert.match(rfidReport(reading).summary, /可核实 1 条，1 条待核对，最新批次 1 条，E0F 数量待核对/)
  }
  const mixed = rfidReport(batch([null, card('A02ABC'), card('A01E0F', 'bad')]))
  assert.equal(mixed.rows.length, 3)
  assert.equal(mixed.incomplete, true)
  assert.match(mixed.summary, /1 条批次时间待核对，E0F 数量待核对/)
  assert.match(mixed.rows[2].note, /批次时间无效/)
  assert.ok(mixed.rows.every(row => !row.unregistered))
  const empty = { status: 'NO_TAG_DETECTED', online: true }
  assert.equal(rfidReport(empty).message, '未读到标签')
  assert.match(rfidReport({ ...empty, tags: [card('A02ABC')] }).message, /不一致/)
  for (const status of ['SCANNING', 'WAITING', 'ERROR', 'UNKNOWN']) {
    assert.doesNotMatch(rfidReport({ status }).message, /未读到标签/)
  }
})

test('conflicting registration, inactive staff and details without verification do not allow attribution', () => {
  const registered = { epc: 'A01E0F', matchStatus: 'REGISTERED', person: { active: true, name: '测试甲' } }
  const report = rfidReport(batch([registered, card('a 01E0F')]))
  assert.ok(report.rows.every(row => row.status === '登记状态待核对' && !row.name && !row.unregistered))
  const rows = rfidReport(batch([
    { ...registered, person: { active: false, name: '测试甲' } },
    { epc: 'A02E0F', person: { active: true, name: '测试乙' } },
  ])).rows
  assert.deepEqual(rows.map(row => row.status), ['人员停用', '登记状态未知'])
  assert.ok(rows.every(row => !row.name && !row.unregistered))
})

test('device capture time takes priority, fallback is batch-specific and skew is strictly over 120s', () => {
  const observedAt = '2026-12-12T16:08:59+08:00'
  const report = rfidReport({ ...batch([{ ...card('A01E0F'), observedAt: first }, card('A02ABC')]), observedAt })
  assert.equal(report.rows[0].observedAt, first)
  assert.equal(report.rows[0].sharedTime, false)
  assert.equal(report.rows[1].sharedTime, true)
  assert.equal(report.rows[1].skew, true)
  assert.equal(report.skew, true)
  const mixed = rfidReport({ ...batch([card('A01E0F', first), card('A02ABC')]), observedAt })
  assert.ok(mixed.rows.every(row => !row.observedAt))
  assert.equal(rfidReport({ ...single, observedAt: '2026-12-12T16:08:00+08:00' }).skew, false)
  assert.equal(rfidReport({ ...single, lastSeenAt: first }).rows[0].observedAt, undefined)
})

test('RFID page rechecks authorization, keeps one report and navigates without transmitting card information', async t => {
  const location = new URL('https://test.invalid/?view=rfid')
  const update = (_, __, url) => { location.href = url }
  const window = Object.assign(new EventTarget(), {
    location, setInterval, clearInterval, setTimeout, clearTimeout, scrollTo() {},
    matchMedia: () => new EventTarget(), history: { pushState: update, replaceState: update },
  })
  const me = '/api/personnel-auth/me'
  const current = '/api/rfid/scans/current'
  const account = { username: 'test', role: 'ADMIN', canBindRfid: true }
  const reading = batch([
    { epc: 'A01E0F', matchStatus: 'REGISTERED', person: { name: '测试甲', active: true } },
    card('A02E0F'), card('A03ABC'),
  ])
  const reads = {
    [me]: account, [current]: { online: true, job: null }, '/api/rfid/status': reading,
    '/api/rfid/auto-scan': { enabled: false, serverManaged: false },
    '/api/system/health': { status: 'UP', controlEnabled: true }, '/api/robot/status': { reachable: true, stale: false },
  }
  const writes = []
  const globals = {
    location, window, sessionStorage: memoryStorage(), localStorage: memoryStorage(),
    document: Object.assign(new EventTarget(), { documentElement: host('html'), querySelector: () => null }),
    EventSource: class { close() {} }, ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    fetch: async (path, init = {}) => {
      if (init.method && init.method !== 'GET') writes.push(path)
      const value = await reads[path]
      if (value instanceof Response) return value.clone()
      return value ? Response.json(value) : new Response(null, { status: 204 })
    },
  }
  const original = Object.getOwnPropertyDescriptors(globalThis)
  let app
  const root = host('root')
  t.after(() => {
    app?.unmount()
    for (const key of Object.keys(globals)) {
      if (original[key]) Object.defineProperty(globalThis, key, original[key])
      else delete globalThis[key]
    }
  })
  Object.assign(globalThis, globals)
  app = renderer.createApp(await loadApp())
  const button = text => flatten(root).find(node => node.tagName === 'BUTTON' && content(node) === text)
  const bind = () => button('前往人员档案绑定')
  const rows = () => flatten(root).filter(node => node.props['data-testid'] === 'rfid-row')
  const refresh = async () => {
    button('刷新读卡状态').props.onClick()
    await tick()
  }
  function anonymous(node) {
    const attrs = Object.values(node.props).filter(value => typeof value === 'string')
    assert.doesNotMatch([node.text, ...attrs].join(' '), /测试甲|A01E0F|A02E0F|A03ABC/)
    node.children.forEach(anonymous)
  }
  app.mount(root)
  await tick()
  assert.equal(rows().length, 3)
  assert.match(content(root), /本次返回 3 个，其中 E0F 结尾 2 个/)
  assert.match(content(root), /仅显示匿名结果/)
  anonymous(root)
  assert.equal(bind(), undefined)
  reads[me] = { ...account, canReadRfidDetails: true, role: 'VIEWER' }
  await refresh()
  assert.equal(rows().length, 3)
  assert.match(content(rows()[0]), /A01E0F.*已登记.*测试甲/)
  assert.equal(bind(), undefined)
  reads[me] = { ...account, canReadRfidDetails: true }
  await refresh()
  assert.ok(bind())
  assert.doesNotMatch(content(rows()[0]), /前往人员档案绑定/)
  assert.match(content(rows()[2]), /A03ABC.*非 E0F.*前往人员档案绑定/)
  const focused = bind()
  const pending = Promise.withResolvers()
  reads[me] = pending.promise
  await refresh()
  anonymous(root)
  assert.equal(button('正在核实权限…'), focused)
  focused.props.onClick()
  assert.equal(location.searchParams.get('view'), 'rfid')
  reads[me] = { ...account, canReadRfidDetails: true }
  pending.resolve(reads[me])
  await tick()
  assert.equal(bind(), focused)
  reads[current] = Response.json({}, { status: 503 })
  await refresh()
  assert.equal(bind(), undefined)
  assert.match(content(root), /最近一次上报/)
  assert.doesNotMatch(content(root), /上次上报，等待本次结果/)
  reads[current] = { online: true, job: { id: 'j', deviceId: 'test', state: 'SCANNING', expiresAt: second } }
  await refresh()
  assert.match(content(root), /上次上报，等待本次结果/)
  assert.equal(bind(), undefined)
  reads[me] = Response.json({}, { status: 401 })
  await refresh()
  anonymous(root)
  assert.ok(button('前往人员档案登录'))
  reads[me] = Response.json({}, { status: 403 })
  await refresh()
  anonymous(root)
  assert.match(content(root), /无权查看标签明细/)
  assert.equal(button('前往人员档案登录'), undefined)
  reads[me] = { ...account, canReadRfidDetails: true }
  reads[current] = { online: true, job: null }
  await refresh()
  bind().props.onClick()
  await tick()
  assert.equal(location.searchParams.get('view'), 'personnel')
  assert.doesNotMatch(location.href, /epc|A01E0F|A02E0F|A03ABC/i)
  assert.deepEqual(writes, [])
})
