// In-process UI checks. No HTTP listener or real device. Map rendering and
// media decoding are outside this suite; the actual Vue page tree is mounted.
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { setImmediate as tick } from 'node:timers/promises'
import { nextTick } from 'vue'
import { host, loadApp, renderer, flatten, content, memoryStorage } from './vueHost.js'

test('navigation, live controls, task forms and isolated simulation', async t => {
  const location = new URL('https://test.invalid/?view=overview')
  let cursor = 0
  const entries = [{ href: location.href, state: { other: 'keep' } }]
  const history = {
    get state() { return entries[cursor].state },
    replaceState(state, _, href) {
      location.href = href
      entries[cursor] = { href, state }
    },
    pushState(state, title, href) {
      entries.length = ++cursor
      this.replaceState(state, title, href)
    },
    go(delta) {
      assert.ok(entries[cursor + delta], 'existing history destination')
      cursor += delta
      location.href = entries[cursor].href
      window.dispatchEvent(new Event('popstate'))
    },
  }
  const window = Object.assign(new EventTarget(), {
    location, setInterval, clearInterval, setTimeout, clearTimeout, scrollTo() {}, confirm: () => false,
    matchMedia: () => new EventTarget(), history,
  })
  const calls = []
  const globals = {
    location, window, sessionStorage: memoryStorage(), localStorage: memoryStorage(),
    document: Object.assign(new EventTarget(), { documentElement: host('html'), querySelector: () => null }),
    EventSource: class { close() {} }, ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    fetch: async (path, init = {}) => {
      calls.push([path, init.method || 'GET'])
      if (path === '/api/personnel-auth/me') return Response.json({ username: 'demo', role: 'REGISTRAR' })
      if (path.startsWith('/api/personnel?')) return Response.json({ items: [], total: 0, page: 0, size: 25 })
      return Response.json({ error: '隔离测试，服务未配置' }, { status: 503 })
    },
  }
  let app
  const original = Object.getOwnPropertyDescriptors(globalThis)
  Object.assign(globalThis, globals)
  t.after(() => {
    app?.unmount()
    for (const key of Object.keys(globals)) {
      if (original[key]) Object.defineProperty(globalThis, key, original[key])
      else delete globalThis[key]
    }
  })
  localStorage.setItem('m20.console.layout.v1', 'handheld')
  const App = await loadApp()
  const root = host('root')
  app = renderer.createApp(App)
  const errors = []
  app.config.errorHandler = e => errors.push(e)
  app.config.warnHandler = msg => { if (!msg.includes('Extraneous non-props')) errors.push(Error(msg)) }
  async function settle() {
    await nextTick()
    await tick()
    if (errors.length) throw errors[0]
  }
  const find = label => flatten(root).find(node => node.tagName === 'BUTTON' &&
    (node.props['aria-label'] === label || content(node) === label || (node.props.role === 'tab' && content(node).endsWith(label))))
  async function click(label) {
    const button = find(label)
    assert.ok(button && !button.props.disabled, 'missing or disabled: ' + label)
    button.props.onClick({})
    await settle()
  }
  async function open(query) {
    location.search = query
    window.dispatchEvent(new Event('popstate'))
    await settle()
  }
  app.mount(root)
  await settle()
  const main = flatten(root).find(node => node.tagName === 'MAIN')
  assert.equal(flatten(main).filter(node => node.tagName === 'H2' && content(node) === '巡检总览').length, 1)
  assert.doesNotMatch(content(main), /巡检数据看板/)
  assert.equal(find('M20 实机工作台'), undefined)
  assert.equal(find('M20 实机'), undefined)
  await click('收起功能栏')
  await click('展开功能栏')
  await click('实时工作台')
  assert.equal(calls.filter(([path]) => path === '/api/robot/status').length, 2)
  assert.ok(find('■ 软件停止'))
  await click('遥控')
  assert.ok(find('起立')?.props.disabled && find('趴下')?.props.disabled && find('回桩充电')?.props.disabled)
  await click('地图场景')
  await click('前往实时工作台建图')
  assert.equal(find('建图').props['aria-selected'], true)
  await click('人员档案')
  await click('返回实时工作台')
  assert.equal(location.search, '')
  await t.test('one personnel guard for sidebar, return and cancelled back/forward traversals', async () => {
    await click('机器狗管理')
    await click('人员档案')
    await click('仿真测试')
    history.go(-1)
    await settle()
    await click('新增人员')
    const field = () => flatten(root).find(node => node.props.name === 'person-name')
    const name = field()
    name.value = '仅限本页测试草稿'
    name.dispatchEvent(new Event('input'))
    await settle()
    const before = structuredClone(entries)
    const dialogs = []
    let allow = false
    window.confirm = text => { dialogs.push(text); return allow }
    await click('人员档案')
    assert.equal(dialogs.length, 0)
    for (const action of ['返回实时工作台', '机器狗管理', '仿真测试', -1, 1, -1, 1]) {
      const count = dialogs.length
      if (typeof action === 'string') await click(action)
      else { history.go(action); await settle() }
      assert.equal(dialogs.length, count + 1)
      assert.match(dialogs.at(-1), /资料尚未保存/)
      assert.equal(location.search, '?view=personnel')
      assert.equal(field(), name)
      assert.equal(field().value, '仅限本页测试草稿')
      assert.deepEqual(entries, before)
    }
    assert.equal(history.state.other, 'keep')
    assert.doesNotMatch(JSON.stringify(entries), /仅限本页测试草稿/)
    allow = true
    history.go(1)
    await settle()
    assert.equal(location.search, '?view=simulation')
    assert.equal(dialogs.length, 8)
    assert.equal(field(), undefined)
    assert.equal(find('模拟急停').props['aria-pressed'], false)
    window.confirm = () => false
  })
  await click('实机巡检任务')
  assert.equal(location.search, '?view=simulation')
  window.confirm = message => message.includes('切换到实机模式')
  await click('实机巡检任务')
  window.confirm = () => false
  assert.doesNotMatch(content(root), /配电房例行巡检/)
  await click('周期巡检')
  assert.equal(location.searchParams.get('panel'), 'schedule')
  await click('返回任务列表')
  await click('高级路线编辑')
  assert.match(content(root), /路线与点位编辑/)
  await open('view=m20-tasks&run=1&route=missing&mode=CHARGE')
  assert.match(content(root), /充电/)
  await open('view=m20-tasks&run=1&panel=schedule&mode=CHARGE&focus=dock')
  assert.match(content(root), /链接同时指定/)
  for (const view of ['maps','records','alerts','robots','rfid','settings','m20-settings']) {
    await open('view=' + view)
    assert.doesNotMatch(content(root), /手持遥控台|驾驶台布局|打开原 M20 控制台/)
    if (['records', 'alerts', 'robots'].includes(view)) {
      assert.ok(find('■ 软件停止'))
      assert.ok(find('刷新设备状态'))
      const dashboardReads = () => calls.filter(([path]) => path.startsWith('/api/dashboard')).length
      const before = dashboardReads()
      await click('刷新设备状态')
      assert.equal(dashboardReads(), before)
      assert.equal(flatten(root).some(node => node.props.class === 'business-navigation'), false)
    }
  }
  await click('查看检测预览')
  assert.match(content(root), /暂无可用检测源/)
  await click('返回检测设置')
  const before = calls.filter(([path]) => path === '/api/robot/status').length
  await click('仿真测试')
  assert.ok(find('模拟急停'))
  assert.equal(find('■ 软件停止'), undefined)
  await click('配置仿真路线')
  assert.equal(location.searchParams.get('view'), 'simulation-tasks')
  assert.match(content(root), /配电房例行巡检/)
  assert.equal(find('周期巡检'), undefined)
  assert.equal(calls.filter(([path]) => path === '/api/robot/status').length, before)
  await open('view=simulation')
  await click('视频监控')
  assert.equal(location.searchParams.get('returnView'), 'simulation')
  await open('view=video&returnView=simulation')
  await click('仿真工作台')
  assert.equal(location.searchParams.get('view'), 'simulation')
  assert.equal(find('■ 软件停止'), undefined)
  await open('view=m20&lang=zh&mode=CHARGE')
  assert.equal(location.search, '?lang=zh')
  assert.ok(find('■ 软件停止'))
  await t.test('read-only review pages keep settings receipts and lead to the original module', async () => {
    const key = 'm20-v2-settings-pending'
    for (const [view, kind, destination] of [
      ['records', 'detection', 'm20-settings'], ['alerts', 'rfid', 'rfid'], ['robots', 'scan', 'rfid'],
      ['records', 'unknown', null],
    ]) {
      app.unmount()
      location.search = '?view=' + view
      const receipt = JSON.stringify({ kind, requestId: 'TEST-001' })
      sessionStorage.setItem(key, receipt)
      app = renderer.createApp(App)
      app.config.errorHandler = e => errors.push(e)
      app.mount(root)
      await settle()
      await click('刷新设备状态')
      assert.equal(flatten(root).filter(n => n.props['aria-label'] === '未决操作核对').length, 1)
      assert.equal(flatten(root).some(n => n.props['data-testid'] === 'settings-release'), false)
      if (destination) {
        await click(destination === 'rfid' ? '前往RFID 管理核对' : '前往检测设置核对')
        assert.equal(location.searchParams.get('view'), destination)
      } else {
        assert.match(content(root), /请人工核对/)
        assert.ok(!find('前往RFID 管理核对') && !find('前往检测设置核对'))
      }
      assert.equal(sessionStorage.getItem(key), receipt)
      sessionStorage.removeItem(key)
    }
  })
  // Restore a receipt left by another view. Review navigates by operation type
  // and does not resubmit the old configuration or RFID command.
  for (const [key, receipt, destination] of [
    ['m20-v2-settings-pending', { kind: 'scan', requestId: 'S1' }, 'rfid'],
    ['m20-v2-settings-pending', { kind: 'detection', requestId: 'D1' }, 'm20-settings'],
    ['m20-v2-configuration-pending', { scope: 'schedule', requestId: 'P1' }, 'm20-tasks'],
    ['m20-v2-configuration-pending', { scope: 'routes', requestId: 'R1', target: { routeId: 'original' } }, 'm20-tasks'],
  ]) {
    app.unmount()
    location.search = ''
    sessionStorage.setItem(key, JSON.stringify(receipt))
    app = renderer.createApp(App)
    app.config.errorHandler = e => errors.push(e)
    app.mount(root)
    await settle()
    await click('核对操作状态')
    assert.equal(location.searchParams.get('view'), destination)
    if (receipt.scope) assert.equal(location.searchParams.get('panel'), receipt.scope)
    if (receipt.target) assert.equal(location.searchParams.get('route'), receipt.target.routeId)
    assert.equal(JSON.parse(sessionStorage.getItem(key)).requestId, receipt.requestId)
    sessionStorage.removeItem(key)
  }
  assert.deepEqual(calls.filter(([, method]) => method !== 'GET'), [])
})
