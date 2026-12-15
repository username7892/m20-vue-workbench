import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { nextTick } from 'vue'
import { host, loadApp, renderer, flatten, content, memoryStorage } from './vueHost.js'

// Mount the real navigation and task views, with all network calls intercepted.
test('inspection filters, stale reads and per-route execution reasons', async t => {
  const location = new URL('https://test.invalid/?view=tasks')
  const navigate = (_, __, href) => { location.href = href }
  const window = Object.assign(new EventTarget(), {
    location, setInterval, clearInterval, setTimeout, clearTimeout, scrollTo() {}, confirm: () => false,
    matchMedia: () => new EventTarget(), history: { pushState: navigate, replaceState: navigate },
  })
  const routes = ['A 区巡检', 'B 区巡检', '待核对'].map((name, i) => ({
    name, id: 'R' + (i + 1), version: 2, points: [{ x: 1, y: 0, yaw: 0, sequence: 0, mapId: 7 }],
  }))
  const bindings = ['A', 'B'].map((mapKey, i) => ({ routeId: routes[i].id, routeVersion: 2, mapKey, mapRevision: 'rev-' + mapKey }))
  const catalog = { activeId: 'A', revisions: { A: 'rev-A', B: 'rev-B' }, maps: ['A', 'B'] }
  const reads = {
    '/api/system/health': { status: 'UP' },
    '/api/workbench/maps/A/grid': { widthCells: 2, heightCells: 2, resolution: 1, pixels: 'AAAAAA==' },
    '/api/routes': routes,
    '/api/workbench/route-maps': bindings,
    '/api/workbench/maps': catalog,
    '/api/map/available': [{ id: 'A', active: true }, { id: 'B', active: false }],
    '/api/tasks/active': null,
  }
  const writes = []
  let writeResponse
  const globals = {
    location, window, sessionStorage: memoryStorage(), localStorage: memoryStorage(),
    document: Object.assign(new EventTarget(), { documentElement: host('html'), querySelector: () => null }),
    EventSource: class { close() {} }, ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    fetch: async (path, options = {}) => {
      if (options.method && options.method !== 'GET') {
        writes.push(path)
        return writeResponse?.(path, JSON.parse(options.body)) ?? Response.json({}, { status: 403 })
      }
      const value = reads[path]
      if (value === null) return new Response(null, { status: 204 })
      if (value === undefined) return Response.json({ error: '测试接口不可用' }, { status: 503 })
      return Response.json(value)
    },
  }
  const original = Object.getOwnPropertyDescriptors(globalThis)
  Object.assign(globalThis, globals)
  const root = host('root')
  let app
  t.after(() => {
    app?.unmount()
    for (const key of Object.keys(globals)) {
      if (original[key]) Object.defineProperty(globalThis, key, original[key])
      else delete globalThis[key]
    }
  })
  const errors = []
  const App = await loadApp()
  async function settle() {
    await nextTick()
    await tick()
    if (errors.length) throw errors[0]
  }
  async function mount() {
    app = renderer.createApp(App)
    app.config.errorHandler = error => errors.push(error)
    app.config.warnHandler = msg => { if (!msg.includes('Extraneous non-props')) errors.push(Error(msg)) }
    app.mount(root)
    await settle()
  }
  const field = name => flatten(root).find(n => n.props['data-testid'] === 'task-' + name)
  const buttons = (subtree = root) => flatten(subtree).filter(n => n.tagName === 'BUTTON')
  const button = (label, subtree) => buttons(subtree).find(n => content(n) === label || n.props['aria-label'] === label)
  const stat = label => buttons().find(n => n.props.class === 'task-stat' && content(n).startsWith(label))
  const rows = () => flatten(root).filter(n => n.tagName === 'TR' && n.parent.tagName === 'TBODY')
  async function click(node) {
    const target = typeof node === 'string' ? button(node) : node
    assert.ok(target && !target.props.disabled, 'button not available: ' + node)
    target.props.onClick({})
    await settle()
  }
  async function history(query) {
    location.search = query
    window.dispatchEvent(new Event('popstate'))
    await settle()
  }
  async function set(name, value) {
    const input = field(name)
    if (input.tagName === 'SELECT') {
      for (const option of input.options) option.selected = option.value === value
      input.dispatchEvent(new Event('change'))
    } else {
      input.value = value
      input.dispatchEvent(new Event('input'))
    }
    await settle()
  }
  function values() {
    return ['search', 'statusFilter', 'robotFilter', 'mapFilter'].map(name => {
      const input = field(name)
      return input?.tagName === 'SELECT' ? input.options[input.selectedIndex]?.value : input?.value
    })
  }
  const expected = [' 巡检 ', 'pending', 'm20', 'A']
  await mount()
  await t.test('only pending is selected even when all rows are pending', async () => {
    await click(stat('当前空闲'))
    await click('周期巡检')
    await click('返回任务列表')
    assert.equal(stat('当前空闲').props['aria-pressed'], true)
    assert.equal(content(stat('当前空闲')), '当前空闲3')
    assert.deepEqual(values(), ['', 'pending', '', ''])
    const [, otherMap, missing] = rows()
    assert.equal(button('执行', otherMap).props.disabled, true)
    assert.match(content(otherMap), /路线使用 B，机器人当前使用 A/)
    assert.ok(button('核对并补绑', missing))
    const reasonId = button('执行', missing).props['aria-describedby']
    assert.match(content(flatten(missing).find(n => n.props.id === reasonId)), /请先核对并补绑/)
  })
  await t.test('retain four filters across task views, sidebar and history', async () => {
    await set('search', expected[0])
    await set('robotFilter', 'm20')
    await set('mapFilter', 'A')
    for (const [action, back] of [
      ['周期巡检', '返回任务列表'], ['高级路线编辑', '返回任务列表'],
      ['执行', '返回任务列表'], ['周期巡检', '巡检任务'], ['周期巡检', 'popstate'],
    ]) {
      await click(action)
      if (back === 'popstate') await history('view=tasks')
      else await click(back)
      assert.deepEqual(values(), expected, action)
      assert.equal(content(stat('全部路线')), '全部路线1')
      assert.match(content(root), /显示 1 \/ 3 项/)
      assert.equal(rows().length, 1)
    }
    assert.equal(localStorage.getItem('m20-inspection-tasks-v1'), null)
  })
  await t.test('simulation has independent filters and no hidden map constraint', async () => {
    await history('view=simulation-tasks')
    await set('search', '配电房')
    await set('statusFilter', 'completed')
    await set('robotFilter', 'indoor')
    await click('实机巡检任务')
    assert.equal(location.search, '?view=simulation-tasks')
    window.confirm = () => true
    for (let i = 0; i < 2; i++) {
      await click('实机巡检任务')
      assert.deepEqual(values(), expected)
      await history('view=simulation-tasks')
      assert.deepEqual(values(), ['配电房', 'completed', 'indoor', undefined])
      assert.match(content(root), /显示 0 \/ 1 项/)
    }
    await click('清除筛选')
    assert.match(content(root), /显示 1 \/ 1 项/)
    await click('实机巡检任务')
    window.confirm = () => false
    assert.deepEqual(values(), expected)
  })
  await t.test('binding errors, stale versions and missing options recover without clearing the map', async () => {
    const path = '/api/workbench/route-maps'
    for (const bad of [[{ ...bindings[0], routeVersion: 1 }], [...bindings, bindings[0]]]) {
      reads[path] = bad
      await click('刷新列表')
      assert.equal(content(stat('全部路线')), '全部路线0')
      assert.match(content(root), /显示 0 \/ 3 项/)
    }
    delete reads[path]
    await click('刷新列表')
    assert.match(content(root), /显示 — \/ 3 项/)
    assert.doesNotMatch(content(root), /没有符合条件|核对并补绑/)
    await set('mapFilter', '')
    assert.equal(rows().length, 2)
    assert.match(content(rows()[0]), /所属地图待核对/)
    assert.equal(button('核对并补绑'), undefined)
    reads[path] = bindings
    await set('mapFilter', 'A')
    for (const [directory, caption] of [[undefined, '读取失败'], [{ activeId: 'B', maps: ['B'] }, '已不可用']]) {
      reads['/api/workbench/maps'] = directory
      await click('刷新列表')
      assert.deepEqual(values(), expected)
      assert.ok(content(field('mapFilter')).includes('A（' + caption + '）'))
      assert.equal(rows().length, 1)
      assert.equal(button('执行').props.disabled, true)
    }
    reads['/api/workbench/maps'] = catalog
    await click('刷新列表')
    assert.equal(button('执行').props.disabled, false)
  })
  await t.test('route and task read failures are distinct from empty arrays and HTTP 204', async () => {
    delete reads['/api/routes']
    await click('刷新列表')
    assert.match(content(root), /巡检路线读取失败.*503/)
    assert.doesNotMatch(content(root), /暂无巡检任务|没有符合条件/)
    reads['/api/routes'] = []
    await click('刷新列表')
    assert.match(content(root), /暂无巡检任务/)
    reads['/api/routes'] = routes
    delete reads['/api/tasks/active']
    await click('刷新列表')
    assert.equal(content(stat('当前空闲')), '当前空闲—')
    assert.doesNotMatch(content(root), /暂无巡检任务|没有符合条件/)
    await click(stat('全部路线'))
    assert.deepEqual(values(), [expected[0], 'all', 'm20', 'A'])
    assert.match(content(rows()[0]), /状态待核对/)
    assert.ok(button('执行').props.disabled)
    await click('清除筛选')
    reads['/api/tasks/active'] = null
    await click('刷新列表')
    assert.equal(content(stat('当前空闲')), '当前空闲3')
    reads['/api/tasks/active'] = { route: routes[0], status: 'RUNNING', completedPoints: 0 }
    await click('刷新列表')
    assert.equal(content(stat('当前空闲')), '当前空闲2')
    assert.equal(button('进度').props.disabled, false)
    await set('mapFilter', 'A')
    await click(stat('当前空闲'))
    assert.match(content(root), /显示 0 \/ 3 项/)
    reads['/api/tasks/active'] = null
    await click('刷新列表')
  })
  await t.test('unknown status and conflicting active maps block execution but preserve confirmed progress', async () => {
    reads['/api/tasks/active'] = { route: routes[0], status: 'UNRECOGNIZED' }
    await click('刷新列表')
    assert.equal(content(stat('当前空闲')), '当前空闲—')
    await click(stat('全部路线'))
    assert.match(content(rows()[0]), /状态待核对/)
    assert.ok(button('执行').props.disabled)
    reads['/api/workbench/maps'] = { ...catalog, activeId: 'B' }
    reads['/api/tasks/active'] = null
    await click('刷新列表')
    assert.match(content(rows()[0]), /活动地图待核对/)
    assert.ok(button('执行').props.disabled)
    reads['/api/tasks/active'] = { route: routes[0], status: 'PAUSED' }
    await click('刷新列表')
    assert.equal(button('进度').props.disabled, false)
    reads['/api/workbench/maps'] = catalog
    reads['/api/tasks/active'] = null
    await click('刷新列表')
  })
  await t.test('history resolves routes outside the filtered rows, remount resets conditions', async () => {
    await history('view=tasks&route=R2')
    assert.equal(flatten(root).find(n => n.props.placeholder === '输入巡检路线名称').value, routes[1].name)
    await click('返回任务列表')
    assert.equal(values()[3], 'A')
    assert.equal(localStorage.getItem('m20-inspection-tasks-v1'), null)
    assert.deepEqual(writes, [])
    app.unmount()
    await mount()
    assert.deepEqual(values(), ['', 'all', '', ''])
  })
  await t.test('a stale event cannot execute with an expired or replaced route', async () => {
    const before = Date.now
    const current = before()
    try {
      Date.now = () => current + 16000
      await click(button('执行', rows()[0]))
      assert.equal(location.search, '?view=tasks')
      assert.match(content(root), /已过期/)
    } finally {
      Date.now = before
    }
    await click('刷新列表')
    const previous = button('执行', rows()[0]).props.onClick
    routes[0].version++
    await click('刷新列表')
    previous({})
    await settle()
    assert.equal(location.search, '?view=tasks')
    assert.match(content(root), /已变化，请重新核对/)
    routes[0].version--
    await click('刷新列表')
    assert.deepEqual(writes, [])
  })

  const routeName = () => flatten(root).find(n => n.props.placeholder === '输入巡检路线名称')
  async function submit(name) {
    const input = routeName()
    input.value = name
    input.dispatchEvent(new Event('input'))
    const form = flatten(root).find(n => n.props.class === 'route-editor-form')
    form.props.onSubmit({ preventDefault() {} })
    await settle()
  }
  await t.test('a late save failure cannot affect the next edit of the same route', async () => {
    await set('search', 'A 区')
    await set('mapFilter', 'A')
    await click('编辑')
    const result = Promise.withResolvers()
    writeResponse = () => result.promise
    await submit('上次提交')
    assert.equal(routeName().props.disabled, true)
    assert.equal(flatten(root).find(n => n.props.class === 'route-editor-form').props.inert, true)
    assert.deepEqual(writes, ['/api/routes/R1'])
    await history('view=tasks')
    assert.equal(routeName().value, '上次提交')
    window.confirm = () => true
    await history('view=tasks')
    assert.match(content(rows()[0]), /操作处理中/)
    await click('编辑')
    result.resolve(Response.json({ error: '先前的失败' }, { status: 400 }))
    await settle()
    assert.equal(routeName().value, routes[0].name)
    assert.doesNotMatch(content(root), /先前的失败/)
    writes.length = 0
  })
  await t.test('retry only the failed binding, then report the saved route hidden by filters', async () => {
    const routeWrites = ['/api/routes/R1', '/api/workbench/route-maps/R1']
    writeResponse = (path, body) => {
      if (path === '/api/routes/R1') {
        routes[0] = { ...body, version: body.version + 1 }
        return Response.json(routes[0])
      }
      if (path === '/api/workbench/route-maps/R1') {
        if (writes.length === 2) return Response.json({ error: '绑定暂未同步' }, { status: 400 })
        bindings[0] = { ...body, routeId: 'R1' }
        return Response.json(bindings[0])
      }
    }
    await submit('仓库')
    assert.deepEqual(writes, routeWrites)
    assert.match(content(root), /路线已在 GOS 保存/)
    assert.doesNotMatch(content(root), /已保存，当前筛选下不可见/)
    await submit('仓库')
    assert.deepEqual(writes, [...routeWrites, '/api/workbench/route-maps/R1'])
    assert.deepEqual(values(), ['A 区', 'all', '', 'A'])
    assert.match(content(root), /已保存，当前筛选下不可见/)
    await click('清除筛选')
    assert.doesNotMatch(content(root), /已保存，当前筛选下不可见/)
    assert.match(content(root), /仓库/)
  })
  await t.test('deleting the charging endpoint keeps the previous action and locks an uncertain save', async () => {
    const point = routes[0].points[0]
    routes[0].points = [{ ...point, pointTask: { action: 'SCAN_SEEK' } },
      { ...point, sequence: 1, pointTask: { action: 'CHARGE' } }]
    await click('刷新列表')
    await click('编辑')
    assert.match(content(root), /P1 搜查.*P2 回充/)
    window.confirm = () => false
    await click('删除 P2')
    assert.ok(button('删除 P2'))
    window.confirm = () => true
    await click('删除 P2')
    assert.equal(button('删除 P2'), undefined)
    let submitted
    writes.length = 0
    writeResponse = (_, body) => {
      submitted = body
      throw new TypeError('response lost')
    }
    await submit('保留搜查')
    assert.deepEqual(submitted.points.map(p => p.pointTask.action), ['SCAN_SEEK'])
    assert.equal(button('保存巡检路线').props.disabled, true)
    await click('读取对应服务器状态（不重发）')
    assert.match(content(root), /服务器路线「仓库」/)
    assert.deepEqual(writes, ['/api/routes/R1'])
  })
})
