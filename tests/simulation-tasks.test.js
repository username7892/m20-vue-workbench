// Mount the actual workbench with an in-memory cache and mocked local assets.
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { setImmediate as tick } from 'node:timers/promises'
import { nextTick } from 'vue'
import { host, loadApp, renderer, flatten, content, memoryStorage } from './vueHost.js'

const storageKey = 'm20-inspection-tasks-v1'
const local = {
  id: 'same', name: '本地巡检', robotId: 'indoor', mapId: 'assembly', scene: '总装车间',
  points: [{ x: 1, y: 2 }, { x: 3, y: 4 }], actions: [], rounds: 1, dwell: 8,
  status: 'pending', completed: 0, updated: 12345,
}
const linked = {
  ...local, gosRouteId: 'G1', name: '正式路线', status: 'running', completed: 1,
  updated: 23456, metadata: { labels: ['保留'], version: 5 },
}

test('simulation tasks isolate the shared cache, progress and emergency state', async t => {
  const location = new URL('https://test.invalid/?view=simulation-tasks')
  const update = (_, __, url) => { location.href = url }
  const timers = new Map()
  let sequence = 0
  const window = Object.assign(new EventTarget(), {
    location, scrollTo() {}, confirm: () => false, setInterval, clearInterval,
    matchMedia: () => new EventTarget(), history: { pushState: update, replaceState: update },
    setTimeout(fn, delay) {
      if (delay !== local.dwell * 1000) return setTimeout(fn, delay)
      timers.set(++sequence, fn)
      return sequence
    },
    clearTimeout(id) {
      if (typeof id === 'number') timers.delete(id)
      else clearTimeout(id)
    },
  })
  const calls = []
  const globals = {
    location, window, sessionStorage: memoryStorage(), localStorage: memoryStorage(),
    document: Object.assign(new EventTarget(), { documentElement: host('html'), querySelector: () => null }),
    EventSource: class { close() {} }, ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    fetch: async (path, init = {}) => {
      calls.push([path, init.method || 'GET'])
      return Response.json([])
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
  const pendingKey = 'm20-v2-settings-pending'
  const receipt = JSON.stringify({ kind: 'scan', requestId: 'test-receipt' })
  sessionStorage.setItem(pendingKey, receipt)
  const App = await loadApp()
  const root = host('root')
  const errors = []
  const dialog = () => flatten(root).find(n => n.tagName === 'DIALOG' && n.props.class === 'task-dialog')
  const button = (label, scope = root) => flatten(scope).find(n => n.tagName === 'BUTTON'
    && (n.props['aria-label'] === label || content(n) === label))
  const rows = () => JSON.parse(localStorage.getItem(storageKey))
  const demo = () => rows().find(item => !item.gosRouteId && item.id === local.id)
  let expectedRoutes
  async function settle() {
    await nextTick()
    await tick()
    if (errors.length) throw errors[0]
    const modal = dialog()
    if (modal && !modal.showModal) {
      modal.showModal = () => { modal.open = true }
      modal.close = () => { modal.open = false }
    }
    assert.deepEqual(rows().filter(row => row.gosRouteId), expectedRoutes)
    assert.equal(sessionStorage.getItem(pendingKey), receipt)
    assert.deepEqual(calls.filter(([path, method]) => method !== 'GET' || path.startsWith('/api/')), [])
  }
  async function mount(task = local) {
    app?.unmount()
    expectedRoutes = [linked]
    localStorage.setItem(storageKey, JSON.stringify([linked, task]))
    location.search = 'view=simulation-tasks'
    app = renderer.createApp(App)
    app.config.errorHandler = error => errors.push(error)
    app.mount(root)
    await settle()
    assert.doesNotMatch(content(root), /正式路线|周期巡检|核对并补绑|高级路线编辑/)
  }
  async function click(label, scope) {
    const target = typeof label === 'string' ? button(label, scope) : label
    assert.ok(target && !target.props.disabled, 'button not available: ' + label)
    target.props.onClick({})
    await settle()
  }
  async function step() {
    for (const [key, fn] of [...timers]) {
      timers.delete(key)
      fn()
    }
    await settle()
  }

  await t.test('reload pauses only a local run, then copy keeps all route fields intact', async () => {
    await mount({ ...local, status: 'running', completed: 1 })
    assert.match(content(root), /已暂停1 \/ 2 点/)
    await click('复制')
    assert.equal(demo().status, 'paused')
    assert.equal(demo().completed, 1)
    assert.equal(rows().length, 3)
    assert.equal(rows()[0].name, local.name + '（副本）')
    assert.equal(rows()[0].status, 'pending')
    assert.equal(rows()[0].completed, 0)
    assert.notEqual(rows()[0].id, local.id)
  })

  await t.test('edit and delete a local task despite a linked record with the same ID', async () => {
    await mount()
    await click('模拟急停')
    await click('新建任务')
    assert.equal(location.search, '?view=simulation-tasks&route=new')
    await click('返回任务列表')
    await click('编辑')
    assert.equal(location.search, '?view=simulation-tasks&route=same')
    assert.ok(button('解除模拟急停'))
    const input = flatten(root).find(n => n.props.placeholder === '输入巡检路线名称')
    assert.equal(input.value, local.name)
    input.value = '编辑本地任务'
    input.dispatchEvent(new Event('input'))
    await click('返回任务列表')
    assert.equal(location.searchParams.get('route'), local.id)
    flatten(root).find(n => n.props.class === 'route-editor-form').props.onSubmit({ preventDefault() {} })
    await settle()
    assert.equal(location.search, '?view=simulation-tasks')
    assert.equal(demo().name, input.value)
    await click('删除')
    await click('确认删除', dialog())
    assert.deepEqual(rows(), [linked])
  })

  await t.test('modal and toolbar stop the same run and preserve a hidden task under its filter', async () => {
    await mount()
    await click('执行')
    assert.equal(dialog().open, true)
    assert.match(content(dialog()), /本地演示，不控制设备.*仿真离线/)
    await click('模拟急停', dialog())
    assert.equal(button('解除模拟急停').props['aria-pressed'], true)
    assert.equal(button('解除模拟急停', dialog()).props['aria-pressed'], true)
    assert.ok(button('开始模拟', dialog()).props.disabled)
    await click('解除模拟急停', dialog())
    await click('开始模拟', dialog())
    const [late] = timers.values()
    assert.equal(timers.size, 1)
    await click('关闭', dialog())
    assert.equal(demo().status, 'running')
    const running = () => flatten(root).find(n => n.props.class === 'task-stat' && content(n).startsWith('执行中'))
    await click(running())
    await click('模拟急停')
    assert.equal(demo().status, 'paused')
    assert.equal(timers.size, 0)
    assert.equal(running().props['aria-pressed'], true)
    assert.match(content(root), /本地演示已暂停，当前筛选未显示该任务/)
    assert.match(content(root), /显示 0 \/ 1 项/)
    await click('查看进度')
    assert.match(content(dialog()), /本地巡检.*请先解除模拟急停/)
    assert.ok(button('继续模拟', dialog()).props.disabled)
    assert.ok(!button('终止任务', dialog()).props.disabled)
    await click('解除模拟急停', dialog())
    await step()
    await step()
    assert.equal(demo().completed, 0)
    await click('继续模拟', dialog())
    late()
    await settle()
    assert.equal(demo().completed, 0)
    assert.equal(timers.size, 1)
    await step()
    assert.equal(demo().completed, 1)
    await click('模拟急停', dialog())
    await step()
    await step()
    assert.equal(demo().completed, 1)
    assert.equal(demo().status, 'paused')
    await click('终止任务', dialog())
    assert.equal(demo().status, 'terminated')
    assert.equal(timers.size, 0)
    assert.ok(button('开始模拟', dialog()).props.disabled)
  })

  await t.test('emergency on the home view stops a hidden run, release needs manual resume', async () => {
    await mount()
    await click('执行')
    await click('开始模拟', dialog())
    await click('关闭', dialog())
    await click('仿真测试')
    assert.equal(location.search, '?view=simulation')
    await click('模拟急停')
    await step()
    await step()
    assert.equal(demo().status, 'paused')
    assert.equal(demo().completed, 0)
    await click('解除模拟急停')
    await click('配置仿真路线')
    assert.equal(location.search, '?view=simulation-tasks')
    await step()
    assert.equal(demo().completed, 0)
    await click('进度')
    await click('继续模拟', dialog())
    await step()
    await step()
    assert.equal(demo().completed, 2)
    assert.equal(demo().status, 'completed')
    assert.equal(timers.size, 0)
  })

  await t.test('stopping from tasks clears the hidden replay request without changing the selected route', async () => {
    await mount()
    await click('仿真测试')
    const selector = () => flatten(root).find(n => n.tagName === 'SELECT' &&
      flatten(n).some(option => option.props.value === 'perimeter'))
    selector().props.onChange({ target: { value: 'perimeter' } })
    await settle()
    await click('播放')
    assert.ok(button('暂停'))
    await click('配置仿真路线')
    await click('模拟急停')
    const label = '仿真测试，模拟急停已触发'
    assert.equal(content(button('告警中心')), '告警中心')
    assert.equal(button(label).props['aria-current'], 'page')
    await click('连接模拟设备')
    assert.match(content(root), /仿真已连接.*模拟急停已触发/)
    const picker = flatten(root).find(n => n.props['aria-label'] === '模拟机器狗')
    picker.props.onChange({ target: { value: 'outdoor' } })
    await settle()
    assert.match(content(root), /仿真离线.*模拟急停已触发/)
    await click(label)
    assert.equal(selector().value, 'perimeter')
    assert.ok(button('播放').props.disabled)
    await click('解除模拟急停')
    assert.ok(!button('播放').props.disabled)
    assert.equal(button(label), undefined)
    await click('播放')
    assert.ok(button('暂停'))
  })

  await t.test('progress preserves the latest linked records after another tab updates the cache', async () => {
    await mount()
    await click('执行')
    await click('开始模拟', dialog())
    expectedRoutes = [{ ...linked, completed: 2, status: 'completed' }, { ...linked, gosRouteId: 'G2' }]
    localStorage.setItem(storageKey, JSON.stringify([...expectedRoutes, demo()]))
    await step()
    expectedRoutes = expectedRoutes.slice(1)
    localStorage.setItem(storageKey, JSON.stringify([...expectedRoutes, demo()]))
    await step()
    assert.equal(demo().status, 'completed')
  })
})
