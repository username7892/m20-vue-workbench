import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'

// Run the browser module in memory, including on Node versions without native TS support.
const built = await build({
  configFile: false, envFile: false, logLevel: 'silent',
  build: { write: false, lib: { entry: 'src/m20-console/dashboard.ts', formats: ['es'] } },
})
const code = built[0].output.find(item => item.type === 'chunk').code
const { readDashboard, taskSummary, shanghaiToday, rangeError, daysBefore, canOpenReport, reportHref, recordStatus,
  hasDetectionStats, statusText, recordTimeIssue, sourceBreakdown } =
  await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))

const from = '2025-12-31', to = '2026-01-01'
function sample(total = 1, page = 0, size = 10) {
  const items = Array.from({ length: Math.min(size, total - page * size) }, (_, i) => ({
    id: 'T-' + (page * size + i), routeName: '巡检', status: 'RUNNING',
    createdAt: i % 2 ? '2026-01-01T15:59:59.999Z' : '2025-12-30T16:00:00Z',
    finishedAt: null, failureCode: null,
  }))
  return {
    from, to, zone: 'Asia/Shanghai', generatedAt: '2026-01-02T00:00:00+08:00', skippedRecords: 1,
    totals: { tasks: total, succeeded: 0, failed: 0, active: total, cancelled: 0, other: 0,
      peopleTracks: 2, noHelmet: null, rfidReads: 1, rfidAbnormal: 0, rfidUnknown: null, objectRecords: 3 },
    daily: [{ date: from, tasks: total, succeeded: 0, failed: 0, peopleTracks: 2, noHelmet: null, rfidAbnormal: 0, objects: 3 }],
    categories: [{ label: '物品', count: 3 }],
    tasks: { page, total, items, size },
  }
}

function fixture(t) {
  const fetch = t.mock.method(globalThis, 'fetch')
  return async (value, page = 0, signal = new AbortController().signal) => {
    fetch.mock.mockImplementation(async () => {
      if (value instanceof Error) throw value
      return value instanceof Response ? value : Response.json(value)
    })
    const result = await readDashboard(from, to, page, signal)
    const [url, options] = fetch.mock.calls.at(-1).arguments
    assert.equal(url, `/api/dashboard?from=${from}&to=${to}&page=${page}`)
    assert.equal(options.method ?? 'GET', 'GET')
    assert.equal(options.signal, signal)
    assert.equal(options.cache, 'no-store')
    return result
  }
}

test('Shanghai dates include both endpoints through a leap year', () => {
  assert.equal(shanghaiToday(new Date('2025-12-31T15:59:59Z')), from)
  assert.equal(shanghaiToday(new Date('2025-12-31T16:00:00Z')), to)
  assert.equal(daysBefore(to, 6), '2025-12-26')
  assert.equal(rangeError('2024-01-01', '2024-12-31'), '')
  assert.match(rangeError('2024-01-01', '2025-01-01'), /366/)
  assert.match(rangeError('2025-02-29', from), /有效日期/)
  assert.match(rangeError(to, from), /晚于/)
})

test('summary preserves server order, original capacity and report links, including a small first page', async t => {
  const read = fixture(t)
  for (const [total, size] of [[0, 10], [3, 10], [5, 10], [13, 10], [13, 2]]) {
    const data = sample(total, 0, size)
    const result = await read(data)
    const summary = taskSummary(result.tasks)
    assert.deepEqual(summary, data.tasks.items.slice(0, 5))
    assert.deepEqual(result.tasks, data.tasks)
    assert.equal(result.taskCountConflict, false)
    assert.deepEqual(result.totals, data.totals)
    assert.deepEqual(result.daily, data.daily)
    assert.deepEqual(result.categories, data.categories)
    assert.equal(result.generatedAt, data.generatedAt)
  }
  const next = sample(13, 1)
  const page = await read(next, 1)
  assert.deepEqual(page.tasks, next.tasks)
  assert.equal(globalThis.fetch.mock.callCount(), 6)
  assert.equal(reportHref('A/1'), '/api/tasks/A%2F1/report.html')
  assert.equal(statusText('CANCELLED'), '已取消')
  assert.equal(statusText('PAUSED'), '已暂停')
})

test('invalid counts are local; zero and explicit null remain distinct', async t => {
  const read = fixture(t)
  const data = sample()
  Object.assign(data.totals, { active: -1, peopleTracks: '1', rfidReads: 1.5, succeeded: null, other: Number.MAX_SAFE_INTEGER + 1 })
  delete data.totals.failed
  data.generatedAt = '2025-12-31T10:00:00'
  data.skippedRecords = -1
  const result = await read(data)
  for (const key of ['active', 'peopleTracks', 'rfidReads', 'succeeded', 'other', 'failed']) {
    assert.equal(result.totals[key], undefined)
  }
  assert.equal(result.totals.noHelmet, null)
  assert.equal(result.totals.rfidAbnormal, 0)
  assert.equal(result.totals.tasks, 1)
  assert.equal(result.generatedAt, null)
  assert.equal(result.skippedRecords, undefined)
  assert.deepEqual(result.tasks, data.tasks)
  assert.deepEqual((await read({ ...data, categories: [] })).categories, [])
  assert.equal((await read({ ...data, categories: [{ label: '', count: 1 }] })).categories, null)
  assert.equal((await read({ ...data, categories: [{ label: '物品', count: '1' }] })).categories, null)
  for (const daily of [null, [{ ...data.daily[0], tasks: null }], [{ ...data.daily[0], objects: -1 }], [...data.daily, ...data.daily]]) {
    const invalid = await read({ ...data, daily })
    assert.equal(invalid.daily, null)
    assert.deepEqual(invalid.categories, data.categories)
  }
})

test('conflicting valid totals are distinguished from missing or malformed totals', async t => {
  const read = fixture(t)
  const data = sample()
  const conflict = await read({ ...data, tasks: { ...data.tasks, total: 0, items: [] } })
  assert.equal(conflict.taskCountConflict, true)
  assert.equal(conflict.tasks, null)
  for (const patch of [{ tasks: null }, { totals: {} }, { totals: null }, { tasks: { ...data.tasks, total: '1' } }]) {
    const result = await read({ ...data, ...patch })
    assert.equal(result.taskCountConflict, false)
    assert.equal(result.tasks, null)
    assert.deepEqual(result.daily, data.daily)
    if ('tasks' in patch) assert.equal(result.totals.tasks, 1)
  }
})

test('bad pagination or damaged task records never produce a summary or report link', async t => {
  const read = fixture(t)
  const data = sample(2)
  const [task, other] = data.tasks.items
  const items = patch => ({ items: [{ ...task, ...patch }, other] })
  for (const patch of [
    { page: 1 }, { size: 0 }, { size: 1 }, { size: 2.5 }, { items: [] }, { items: [task] },
    { items: [task, task] }, { items: [null, other] }, items({ id: ' ' }), items({ id: '..' }),
    items({ id: '\ud800' }), items({ status: {} }), items({ createdAt: '2025-12-30T15:59:59Z' }),
    items({ createdAt: '2026-01-01T16:00:00Z' }), items({ createdAt: '2025-12-31T12:00:00' }),
    items({ createdAt: '2025-12-32T12:00:00+08:00' }), items({ finishedAt: 'bad' }),
  ]) {
    const result = await read({ ...data, tasks: { ...data.tasks, ...patch } })
    assert.equal(result.tasks, null, JSON.stringify(patch))
    assert.equal(result.taskCountConflict, false)
    assert.deepEqual(result.totals, data.totals)
  }
  const unnamed = await read({ ...data, tasks: { ...data.tasks, ...items({ routeName: null }) } })
  assert.equal(unnamed.tasks.items[0].routeName, '')
})

test('invalid envelope, wrong dates and conflicting zones fail the whole read', async t => {
  const read = fixture(t)
  const data = sample()
  for (const invalid of [null, [], { ...data, from: to }, { ...data, to: from }, { ...data, zone: 'UTC' }, { ...data, zone: null }]) {
    await assert.rejects(read(invalid), /统计响应异常/)
  }
  const offset = await read({ ...data, zone: '+08:00' })
  assert.equal(offset.zone, '+08:00')
})

test('each task ID is checked against the decoded report path, not just URI encoding', async t => {
  const read = fixture(t)
  for (const id of ['巡检 01', 'T-02', '巡检🐾']) {
    assert.equal(canOpenReport(id), true)
    assert.equal(reportHref(id), '/api/tasks/' + encodeURIComponent(id) + '/report.html')
  }
  for (const id of ['A/1', 'a\\b', 'a?1', 'a#1', 'a%2F', 'a;1', 'a\u0000', 'x\u007f']) {
    const data = sample()
    data.tasks.items[0].id = id
    assert.equal((await read(data)).tasks.items[0].id, id)
    assert.equal(canOpenReport(id), false)
  }
  for (const id of [' ', '.', '..', '\ud800']) assert.equal(canOpenReport(id), false)
  assert.equal(recordStatus('PAUSED'), '已暂停')
  assert.equal(recordStatus('OTHER_1'), '状态待核对 · OTHER_1')
  assert.equal(recordStatus('sensitive details'), '状态待核对')
})

test('distinguish a verified out-of-range page from invalid totals, offsets, page lengths and rows', async t => {
  const read = fixture(t)
  assert.equal((await read(sample(3, 1, 2), 1)).tasks.items.length, 1)
  for (const total of [0, 6, 10]) {
    const result = await read(sample(total, 1), 1)
    assert.equal(result.tasks, null)
    assert.equal(result.taskIssue.outOfRange, true)
  }
  for (const patch of [{ page: 0 }, { size: 0 }, { size: 1.5 }, { total: 1 }, { total: '0' }]) {
    const data = sample(0, 1)
    Object.assign(data.tasks, patch)
    const result = await read(data, 1)
    assert.equal(result.tasks, null)
    assert.equal(result.taskIssue.outOfRange, false)
  }
  const huge = sample(3, 2)
  huge.tasks.size = Number.MAX_SAFE_INTEGER
  assert.equal((await read(huge, 2)).taskIssue.outOfRange, false)
  const broken = sample(3, 1, 2)
  broken.tasks.items = []
  assert.match((await read(broken, 1)).taskIssue.message, /条数/)
})

test('alerts require a supported historical metric (including null) or a nonempty unambiguous category list', async t => {
  const read = fixture(t)
  const data = { ...sample(), totals: { tasks: 1, peopleTracks: 2, rfidReads: 3 }, categories: [] }
  assert.equal(hasDetectionStats(await read(data)), false)
  for (const key of ['noHelmet', 'rfidAbnormal', 'rfidUnknown', 'objectRecords']) {
    for (const value of [0, 1, null, -1, 0.1, '1']) {
      const result = await read({ ...data, totals: { ...data.totals, [key]: value } })
      assert.equal(hasDetectionStats(result), [0, 1, null].includes(value))
    }
  }
  const categories = [{ label: '工具箱', count: 3 }]
  assert.equal(hasDetectionStats(await read({ ...data, categories })), true)
  const conflict = await read({ ...data, categories: [...categories, { label: ' 工具箱 ', count: 2 }] })
  assert.equal(conflict.categories, null)
  assert.equal(hasDetectionStats(conflict), false)
})

test('only the explicit proxy error means unconfigured; transport, malformed response and cancellation stay distinct', async t => {
  const read = fixture(t)
  const message = { error: 'M20 后端未配置' }
  await assert.rejects(read(Response.json(message, { status: 503 })), /统计服务未接通/)
  await assert.rejects(read(Response.json(message, { status: 502 })), /HTTP 502/)
  for (const status of [401, 403]) {
    await assert.rejects(read(Response.json(message, { status })), { status })
  }
  await assert.rejects(read(Response.json({ error: '繁忙' }, { status: 503 })), /HTTP 503/)
  await assert.rejects(read(new Response('bad', { status: 503 })), /HTTP 503/)
  await assert.rejects(read(new Response('bad')), /统计响应异常/)
  await assert.rejects(read(new TypeError('unreachable')), /网络错误/)
  const cancelled = new AbortController()
  cancelled.abort()
  await assert.rejects(read(cancelled.signal.reason, 0, cancelled.signal), { name: 'AbortError' })
})

test('record clock warnings keep original timestamps and never infer an offset for an old task', () => {
  const task = Object.freeze({ createdAt: '2024-06-18T07:15:31.046288Z', finishedAt: '2024-06-18T07:30:26.896114Z' })
  assert.equal(recordTimeIssue(task, '2024-06-17T21:49:47.099283714Z'), '创建晚于统计生成')
  assert.equal(recordTimeIssue(task, '2024-06-18T15:16:00+08:00'), '结束晚于统计生成')
  assert.equal(recordTimeIssue(task, '2026-12-15T11:12:00+08:00'), '')
  assert.equal(recordTimeIssue({ ...task, finishedAt: '2024-06-17T21:00:00Z' }, null), '结束早于创建')
})

test('unknown source stays unverified, demo IDs cannot contribute to real successes', async t => {
  const data = sample(4)
  const items = data.tasks.items
  items[0].source = 'REAL'
  items[1].source = 'REAL'
  items[1].id = 'demo-01'
  items[2].source = 'DEMO'
  items[3].source = 'UNRECOGNIZED'
  for (const row of items) row.status = 'SUCCEEDED'
  const result = await fixture(t)(data)
  assert.equal(sourceBreakdown(result.tasks.items), '实机 1（成功 1） · 演示 2（成功 2） · 来源待核实 1（成功 1）')
})
