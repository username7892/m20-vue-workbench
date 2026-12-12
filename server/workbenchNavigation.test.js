import test from 'node:test'
import assert from 'node:assert/strict'
import { readSection, recordPageOnReturn, sectionHistoryState, sectionUrl, reviewTarget } from '../src/workbench/workbenchNavigation.js'

const base = 'https://workbench.invalid/'
const read = query => readSection(base + '?' + query)
test('only the matching history entry restores a verified record page', () => {
  const section = read('view=records&from=2026-12-01&to=2026-12-07')
  const { from, to } = section
  const entry = sectionHistoryState({ other: 'keep' }, 3, { from, to, page: 1, items: ['private'] })
  assert.deepEqual(entry, { other: 'keep', m20Position: 3, m20Records: { from, to, page: 1 } })
  assert.equal(recordPageOnReturn(section, entry), 1)
  assert.equal(recordPageOnReturn({ ...section, view: 'alerts' }, entry), 0)
  assert.equal(recordPageOnReturn({ ...section, to: '2026-12-08' }, entry), 0)
  for (const page of [null, -1, 0.5, '1', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(recordPageOnReturn(section, { m20Records: { from, to, page } }), 0)
  }
  const other = sectionHistoryState(entry, 4)
  assert.deepEqual(other, { other: 'keep', m20Position: 4 })
  assert.equal(recordPageOnReturn(section, other), 0)
  assert.equal(recordPageOnReturn(section, entry), 1)
})
test('old links clear task and dashboard parameters and preserve unrelated state', () => {
  const old = read('view=m20&panel=schedule&mode=CHARGE&route=x&edit=1&run=1&focus=dock&from=2026-12-01&to=2026-12-07&metric=rfid&lang=zh#top')
  assert.equal(old.href, base + '?lang=zh#top')
  assert.deepEqual(old, readSection(old.href))
  assert.equal(read('view=overview').view, 'overview')
  assert.equal(read('view=m20-settings').view, 'm20-settings')
  assert.equal(read('view=m20-tasks').view, 'tasks')
  assert.equal(read('view=simulation-tasks&run=1&mode=CHARGE').mode, 'PATROL')
})
test('dashboard distinguishes missing dates from empty, partial and invalid ranges', () => {
  for (const view of ['overview', 'records', 'alerts']) {
    for (const [query, from, to] of [
      ['', null, null],
      ['&from=&to=', '', ''],
      ['&from=2026-01-01', '2026-01-01', ''],
      ['&to=2026-12-31', '', '2026-12-31'],
      ['&from=2026-02-30&to=bad', '2026-02-30', 'bad'],
    ]) {
      const state = read('view=' + view + query)
      assert.deepEqual([state.from, state.to], [from, to])
      const link = sectionUrl(base, view, { from, to })
      assert.deepEqual([link.searchParams.get('from'), link.searchParams.get('to')], [from, to])
    }
  }
})
test('dashboard links carry explicit ranges, allow only two alert targets and preserve other URL state', () => {
  const range = { from: '2026-12-06', to: '2026-12-12' }
  const initial = base + '?view=records&lang=zh&from=old&to=old&metric=rfid#top'
  for (const view of ['overview', 'records', 'alerts']) {
    for (const metric of ['helmet', 'rfid', 'objects', '']) {
      const link = sectionUrl(initial, view, { ...range, metric })
      const expected = view === 'alerts' && ['helmet', 'rfid'].includes(metric) ? metric : ''
      const state = readSection(link.href)
      assert.deepEqual([state.view, state.from, state.to, state.metric], [view, range.from, range.to, expected])
      assert.equal(link.searchParams.get('metric'), expected || null)
      assert.equal(link.searchParams.get('lang'), 'zh')
      assert.equal(link.hash, '#top')
      assert.equal(read('view=' + view + '&metric=' + metric).metric, expected)
    }
  }
  const rail = sectionUrl(base + '?view=alerts&metric=helmet', 'alerts', range)
  assert.equal(rail.searchParams.has('metric'), false)
})
test('other views neither inherit nor accept dashboard-only parameters', () => {
  const range = { from: '2026-06-01', to: '2026-06-07', metric: 'rfid' }
  const alert = sectionUrl(base + '?lang=zh#top', 'alerts', range)
  for (const view of ['workbench', 'video', 'simulation', 'tasks', 'm20-tasks', 'maps', 'robots']) {
    const target = sectionUrl(alert.href, view, range)
    for (const key of Object.keys(range)) assert.equal(target.searchParams.has(key), false)
    const direct = new URL(target.href)
    for (const [key, value] of Object.entries(range)) direct.searchParams.set(key, value)
    const state = readSection(direct.href)
    assert.deepEqual([state.from, state.to, state.metric], [null, null, ''])
    assert.equal(state.href, target.href)
  }
})
test('explicit execution links preserve route IDs and normalize conflicting modes', () => {
  const href = sectionUrl(base, 'm20-tasks', { mode: 'CHARGE', editorId: 'R1 / 中文&1' }).href
  const charge = readSection(href)
  assert.equal(charge.mode, 'CHARGE')
  assert.equal(charge.editorId, 'R1 / 中文&1')
  const schedule = readSection(href + '&panel=schedule')
  assert.ok(schedule.conflict)
  assert.equal(schedule.panel, 'schedule')
  assert.equal(schedule.mode, 'PATROL')
  const dock = readSection(schedule.href + '&focus=dock')
  assert.ok(dock.focusDock && dock.conflict)
  assert.equal(dock.panel, '')
  assert.equal(dock.mode, 'PATROL')
  assert.equal(sectionUrl(dock.href, 'workbench').href, base)
  assert.equal(sectionUrl(href, 'simulation').href, base + '?view=simulation')
  assert.equal(read('view=video&focus=detection').detection, true)
})
test('unresolved actions lead to their own readback instead of an unrelated task', () => {
  const store = { trackedMapSwitch: () => '', directOperation: {}, settingsOperation: {}, configuration: {} }
  const review = () => reviewTarget(store, false, 'R')
  assert.equal(review().options.panel, 'schedule')
  for (const [scope, id] of [['routes', 'm20-tasks'], ['map-preview', 'maps'], ['dock:5', 'm20-tasks']]) {
    store.configuration = { uncertain: true, scope }
    assert.equal(review().id, id)
  }
  for (const kind of ['rfid','scan','detection']) {
    store.settingsOperation = { uncertain: true, kind }
    assert.equal(review().id, kind === 'detection' ? 'm20-settings' : 'rfid')
  }
  store.directOperation = { uncertain: true, kind: 'STAND_UP' }
  assert.equal(review().tab, 'manual')
  store.directOperation.kind = 'SAVE'
  assert.equal(review().tab, 'mapping')
  assert.equal(reviewTarget(store, true).tab, 'navigation')
})
