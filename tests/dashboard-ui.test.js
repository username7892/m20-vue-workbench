import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { nextTick } from 'vue'
import { host, loadApp, renderer, flatten, content, memoryStorage } from './vueHost.js'

function sample({ from, to, page }, total = 13) {
  const items = Array.from({ length: Math.min(total - page * 10, 10) }, (_, i) => ({
    id: 'id-' + (page * 10 + i), routeName: i ? '路线' + (page * 10 + i) : null,
    status: 'RUNNING', createdAt: to + 'T09:00:00+08:00',
  }))
  return {
    from, to, zone: 'Asia/Shanghai', generatedAt: to + 'T09:00:00+08:00', skippedRecords: 1,
    totals: { tasks: total, active: total, cancelled: 0, failed: 0, succeeded: 0, other: 0,
      peopleTracks: 3, noHelmet: 0, rfidAbnormal: null, rfidUnknown: 1, objectRecords: 4 },
    daily: [{ date: to, tasks: total, succeeded: 0, failed: 0, peopleTracks: 3, noHelmet: 0, rfidAbnormal: null, objects: 4 }],
    tasks: { items, total, size: 10, page }, categories: [],
  }
}

test('dashboard navigation, query snapshots and recovery', async t => {
  const location = new URL('https://test.invalid/?view=overview&lang=zh#top')
  const update = (state, _, href) => { window.history.state = state; location.href = href }
  const push = t.mock.fn(update)
  const window = Object.assign(new EventTarget(), {
    location, setInterval, clearInterval, setTimeout, clearTimeout, scrollTo() {},
    matchMedia: () => new EventTarget(), history: { pushState: push, replaceState: update },
  })
  const reads = [], writes = [], errors = []
  const ok = query => Response.json(sample(query))
  let respond = ok
  const globals = {
    location, window, sessionStorage: memoryStorage(), localStorage: memoryStorage(),
    document: Object.assign(new EventTarget(), { documentElement: host('html'), querySelector: () => null }),
    EventSource: class { close() {} }, ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    fetch: async (path, init = {}) => {
      if ((init.method ?? 'GET') !== 'GET') writes.push(path)
      if (!path.startsWith('/api/dashboard?')) return Response.json({}, { status: 503 })
      const query = Object.fromEntries(new URL(path, location).searchParams)
      query.page = Number(query.page)
      reads.push(query)
      return respond(query, init.signal)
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
  const root = host('root')
  const all = id => flatten(root).filter(node => node.props['data-testid'] === id)
  const byId = id => all(id)[0]
  const field = name => flatten(root).find(node => node.props.name === 'dashboard-' + name)
  const body = () => content(byId('dashboard-page'))
  const A = '2026-01-01', B = '2026-01-02', C = '2026-01-03', end = '2026-01-07'
  const search = view => '?view=' + view + '&from=' + A + '&to=' + end
  async function settle() {
    await nextTick()
    await tick()
    if (errors.length) throw errors[0]
  }
  async function open(href, state = null) {
    location.href = new URL(href, location)
    window.history.state = state
    window.dispatchEvent(new Event('popstate'))
    await settle()
  }
  async function click(name) {
    const node = byId(name) ?? flatten(root).find(n => n.tagName === 'BUTTON' && (n.props['aria-label'] === name || content(n) === name))
    assert.ok(node && !node.props.disabled, name)
    node.props.onClick({ button: 0, preventDefault() {} })
    await settle()
  }
  async function edit(value) {
    field('from').value = value
    field('from').dispatchEvent(new Event('input'))
    await settle()
  }
  async function submit() {
    flatten(byId('dashboard-page')).find(n => n.tagName === 'FORM').props.onSubmit({ preventDefault() {} })
    await settle()
  }

  app = renderer.createApp(await loadApp({
    VITE_M20_DEVICE_ID: 'test', VITE_M20_BACKEND_ID: 'test', VITE_M20_VERIFIED: 'evidence',
  }))
  app.config.errorHandler = err => errors.push(err)
  app.mount(root)
  await settle()
  assert.equal(reads.length, 1)
  assert.equal(location.searchParams.get('from'), reads[0].from)
  assert.equal(location.searchParams.get('to'), reads[0].to)
  assert.equal(location.hash, '#top')
  assert.equal(push.mock.callCount(), 0)

  await t.test('invalid links do not fall back to today, summaries never contain reports', async () => {
    for (const range of ['from=&to=', 'to=' + end, 'from=2026-02-30&to=2026-03-01', 'from=2025-01-01&to=2026-01-02']) {
      await open('?view=overview&' + range)
      assert.equal(reads.length, 1)
      assert.equal(byId('task-summary'), undefined)
    }
    for (const n of [0, 3, 5, 13]) {
      respond = q => Response.json(sample(q, n))
      if (n === 0) await open(search('overview'))
      else await click('dashboard-refresh')
      assert.equal(all('summary-row').length, Math.min(n, 5))
      assert.equal(byId('task-report'), undefined)
      assert.equal(byId('tasks-next'), undefined)
      assert.ok(byId('all-records'))
      assert.match(body(), /每日巡检趋势/)
      assert.match(body(), /1 条记录损坏/)
      assert.doesNotMatch(body(), /最近巡检任务|RFID 档案|结果码/)
      if (!n) assert.match(body(), /所选日期内暂无巡检任务/)
      else assert.match(body(), /未命名路线/)
    }
    respond = ok
  })

  await t.test('links and paging use applied dates, page 2 is not reused on overview', async () => {
    await edit(B)
    assert.match(body(), /日期已修改/)
    await click('dashboard-refresh')
    assert.equal(field('from').value, B)
    assert.equal(reads.at(-1).from, A)
    assert.equal(new URL(byId('all-records').props.href).searchParams.get('from'), A)
    await click('all-records')
    assert.equal(field('from').value, A)
    assert.equal(all('task-report').length, 10)
    await edit('')
    await click('tasks-next')
    assert.equal(all('task-report').length, 3)
    await click('dashboard-refresh')
    await click('上一页')
    assert.equal(field('from').value, '')
    await click('tasks-next')
    await click('巡检总览')
    assert.deepEqual(reads.slice(-6), [0, 1, 1, 0, 1, 0].map(page => ({ from: A, to: end, page })))
    assert.equal(all('summary-row').length, 5)
    assert.doesNotMatch(body(), /路线11/)
  })

  await t.test('alert links keep native modified clicks, focus-only changes reuse data, history restores dates', async () => {
    const origin = location.href
    const helmet = byId('metric-helmet')
    assert.equal(helmet.tagName, 'A')
    assert.match(content(helmet), /0条/)
    assert.match(content(byId('metric-rfid')), /暂无数据/)
    assert.equal(byId('metric-objects').tagName, 'ARTICLE')
    for (const event of [{ ctrlKey: true }, { metaKey: true }, { button: 1 }]) helmet.props.onClick(event)
    assert.equal(location.href, origin)
    await click('metric-helmet')
    assert.ok(byId('metric-helmet').props['data-targeted'])
    const before = reads.length
    await open(search('alerts') + '&metric=rfid')
    assert.ok(byId('metric-rfid').props['data-targeted'])
    assert.equal(byId('metric-rfid').tagName, 'ARTICLE')
    assert.equal(reads.length, before)
    await edit(B)
    await submit()
    const target = location.href
    assert.equal(reads.length, before + 1)
    assert.equal(location.searchParams.get('from'), B)
    assert.equal(location.searchParams.get('metric'), 'rfid')
    const pushes = push.mock.callCount()
    await open(origin)
    await open(target)
    assert.deepEqual(reads.slice(-2).map(q => q.from), [A, B])
    assert.equal(push.mock.callCount(), pushes)
    await click('巡检总览')
    assert.equal(location.searchParams.has('metric'), false)
    assert.equal(field('from').value, B)
  })

  await t.test('failed query B keeps A; retry uses B even after draft C, refresh and links use A', async () => {
    await open(search('overview'))
    const failedB = () => Response.json({ error: 'M20 后端未配置' }, { status: 503 })
    respond = failedB
    await edit(B)
    await submit()
    assert.match(body(), /统计服务未接通/)
    assert.equal(location.searchParams.get('from'), A)
    assert.equal(new URL(byId('all-records').props.href).searchParams.get('from'), A)
    await edit(C)
    respond = ok
    await click('dashboard-retry')
    assert.equal(reads.at(-1).from, B)
    assert.equal(field('from').value, C)
    assert.equal(location.searchParams.get('from'), B)
    respond = failedB
    await submit()
    respond = ok
    await click('dashboard-refresh')
    assert.equal(reads.at(-1).from, B)
    assert.equal(byId('dashboard-retry'), undefined)
    await click('all-records')
    respond = failedB
    await click('tasks-next')
    assert.equal(all('task-report').length, 10)
    await edit(A)
    respond = ok
    await click('dashboard-retry')
    assert.deepEqual(reads.at(-1), { from: B, to: end, page: 1 })
    assert.equal(all('task-report').length, 3)
  })

  await t.test('a later draft survives in-flight requests and late results cannot overwrite another view', async () => {
    let resolve, signal
    respond = (query, current) => new Promise(done => { signal = current; resolve = () => done(ok(query)) })
    await submit()
    await edit(C)
    resolve()
    await settle()
    assert.equal(field('from').value, C)
    assert.equal(location.searchParams.get('from'), A)
    await submit()
    respond = ok
    await click('巡检总览')
    assert.equal(signal.aborted, true)
    resolve()
    await settle()
    assert.equal(location.searchParams.get('from'), A)
    assert.ok(byId('task-summary'))
    assert.equal(byId('dashboard-retry'), undefined)
  })

  await t.test('malformed partitions cannot create reports or hide valid alerts', async () => {
    respond = q => {
      const data = sample(q)
      data.tasks.total++
      data.totals.peopleTracks = -2
      delete data.categories
      return Response.json(data)
    }
    await click('dashboard-refresh')
    assert.match(content(byId('metric-tasks')), /任务数量待核对/)
    assert.match(content(byId('metric-people')), /数据异常/)
    assert.match(body(), /物品分类数据异常/)
    assert.equal(all('summary-row').length, 0)
    await click('all-records')
    assert.equal(all('task-report').length, 0)
    await open(search('alerts'))
    assert.match(content(byId('metric-helmet')), /0条/)
    assert.deepEqual(writes, [])
  })

  await t.test('record page restoration belongs to the history entry and never leaks into a new visit', async () => {
    respond = ok
    await click('巡检记录')
    await click('tasks-next')
    const href = location.href
    const state = window.history.state
    assert.deepEqual(state.m20Records, { from: A, to: end, page: 1 })
    assert.equal(location.searchParams.has('page'), false)
    await click('告警中心')
    assert.equal(window.history.state.m20Records, undefined)
    const before = reads.length
    await open(href, state)
    assert.deepEqual(reads.slice(before), [{ from: A, to: end, page: 1 }])
    assert.equal(all('task-report').length, 3)
    await click('巡检总览')
    await click('all-records')
    assert.equal(reads.at(-1).page, 0)
    assert.equal(window.history.state.m20Records.page, 0)
    assert.equal(all('task-report').length, 10)
  })

  await t.test('only validated pages replace visible results and recovery uses the original request dates', async () => {
    await click('tasks-next')
    await edit(B)
    respond = q => Response.json(sample(q, 6))
    await click('dashboard-refresh')
    assert.match(body(), /当前页超出范围/)
    assert.equal(content(byId('dashboard-retry')), '回到第 1 页')
    assert.equal(all('task-report').length, 3)
    assert.equal(window.history.state.m20Records.page, 1)
    await click('dashboard-retry')
    assert.deepEqual(reads.at(-1), { from: A, to: end, page: 0 })
    assert.equal(field('from').value, B)
    assert.equal(all('task-report').length, 6)
    assert.equal(byId('tasks-next'), undefined)
    assert.equal(window.history.state.m20Records.page, 0)
    respond = q => {
      const data = sample(q)
      data.totals.tasks++
      return Response.json(data)
    }
    await submit()
    assert.match(body(), /任务数量待核对/)
    assert.equal(all('task-report').length, 6)
    assert.equal(location.searchParams.get('from'), A)
    await edit(C)
    respond = q => Response.json(sample(q, 0))
    await click('dashboard-retry')
    assert.equal(location.searchParams.get('from'), B)
    assert.equal(field('from').value, C)
    assert.equal(byId('task-report'), undefined)
    assert.match(body(), /所选日期内暂无巡检任务/)
    assert.doesNotMatch(body(), /未计入检测统计/)
  })

  await t.test('unsupported report links are local to a row, tools remain independent of the query', async () => {
    respond = q => {
      const data = sample(q, 2)
      data.tasks.items[0].id = '巡检 01'
      data.tasks.items[1].id = 'A/1'
      data.tasks.items[1].status = 'UNFAMILIAR'
      return Response.json(data)
    }
    await submit()
    assert.equal(all('task-report').length, 1)
    const link = byId('task-report').props
    assert.equal(link.href, '/api/tasks/' + encodeURIComponent('巡检 01') + '/report.html')
    assert.match(link['aria-label'], /巡检 01/)
    assert.equal(link.rel, 'noopener noreferrer')
    assert.match(body(), /A\/1/)
    assert.match(body(), /报告链接不可用/)
    assert.match(body(), /状态待核对/)
    const before = reads.length
    await click('record-tools')
    assert.match(body(), /录像回放与导出尚未验证/)
    assert.equal(reads.length, before)
    const evidence = () => flatten(root).filter(n => n.props.href === '/legacy-open/evidence-files.html')
    assert.equal(evidence().length, 1)
    respond = () => new Response(null, { status: 503 })
    await click('告警中心')
    assert.equal(evidence().length, 1)
    assert.equal(evidence()[0].props.rel, 'noopener noreferrer')
    assert.match(body(), /统计服务暂不可用/)
    assert.equal(byId('metric-helmet'), undefined)
  })

  await t.test('alerts keep dates when the whole partition is missing, and never mix accepted partial results', async () => {
    respond = ok
    await open(search('alerts'))
    await edit(B)
    const empty = q => ({ ...sample(q), totals: { tasks: 13 }, categories: [] })
    respond = q => Response.json(empty(q))
    await submit()
    assert.match(body(), /本次未返回可用的检测统计/)
    assert.equal(location.searchParams.get('from'), A)
    assert.match(content(byId('metric-objects')), /4 条/)
    respond = q => Response.json({ ...empty(q), categories: [{ label: '工具箱', count: 2 }] })
    await click('dashboard-retry')
    assert.match(body(), /工具箱/)
    assert.match(content(byId('metric-objects')), /数据异常/)
    assert.match(content(byId('metric-helmet')), /数据异常/)
    assert.equal(location.searchParams.get('from'), B)
    respond = q => Response.json({ ...empty(q), totals: { noHelmet: null } })
    await click('dashboard-refresh')
    assert.match(content(byId('metric-helmet')), /暂无数据/)
    assert.doesNotMatch(body(), /工具箱/)
    assert.match(body(), /暂无物品分类数据/)
  })

  await t.test('401 and 403 immediately revoke displayed history and per-entry recovery, ordinary failures do not', async () => {
    for (const view of ['records', 'alerts']) {
      respond = ok
      await open(search(view))
      const result = view === 'records' ? 'task-report' : 'metric-helmet'
      for (const status of [401, 403]) {
        if (view === 'records') await click('tasks-next')
        respond = () => Response.json({ error: 'sensitive detail' }, { status: 503 })
        await click('dashboard-refresh')
        assert.ok(byId(result))
        respond = () => Response.json({ error: 'sensitive detail' }, { status })
        const before = reads.length
        await click('dashboard-refresh')
        assert.equal(reads.length, before + 1)
        assert.match(body(), status === 401 ? /登录状态已失效/ : /无权查看/)
        assert.doesNotMatch(body(), /sensitive detail|上次结果/)
        assert.equal(byId(result), undefined)
        assert.equal(byId('displayed-range'), undefined)
        assert.equal(byId('dashboard-retry'), undefined)
        assert.equal(window.history.state.m20Records, undefined)
        respond = ok
        await submit()
        assert.equal(reads.at(-1).page, 0)
        assert.ok(byId(result))
      }
    }
  })

  await t.test('duplicate submissions share a request and a stale 403 cannot revoke a newer query', async () => {
    let endOld
    respond = () => new Promise(resolve => { endOld = () => resolve(new Response(null, { status: 403 })) })
    await edit(B)
    const before = reads.length
    await submit()
    await submit()
    assert.equal(reads.length, before + 1)
    await edit(C)
    respond = ok
    await submit()
    endOld()
    await settle()
    assert.ok(byId('metric-helmet'))
    assert.equal(location.searchParams.get('from'), C)
    assert.doesNotMatch(body(), /无权查看/)
    assert.deepEqual(writes, [])
  })
  await t.test('task origins stay separate and daily alert links preserve the category on return', async () => {
    respond = query => {
      const d = sample(query, 4)
      d.tasks.items.forEach((row, i) => {
        row.id = 'demo-' + i
        row.status = 'SUCCEEDED'
      })
      d.totals.succeeded = d.daily[0].succeeded = 4
      d.totals.active = 0
      d.totals.noHelmet = d.daily[0].noHelmet = 3
      return Response.json(d)
    }
    await open(search('overview'))
    assert.match(content(byId('source-count')), /实机 0（成功 0）.*演示 4（成功 4）/)
    await click('metric-helmet')
    assert.match(content(byId('alert-days')), /未戴头盔轨迹/)
    const previous = location.search
    await click('alert-records')
    assert.equal(location.searchParams.get('view'), 'records')
    assert.equal(location.searchParams.get('from'), end)
    assert.equal(location.searchParams.get('to'), end)
    await open(previous)
    assert.equal(location.searchParams.get('metric'), 'helmet')
    assert.ok(byId('alert-days'))
    assert.deepEqual(writes, [])
  })
})
