import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { build } from 'vite'
import { memoryStorage } from './vueHost.js'

const built = await build({
  configFile: false, envFile: false, logLevel: 'silent',
  build: {
    write: false, lib: { entry: 'src/m20-console/store.ts', formats: ['cjs'] },
    rollupOptions: { external: ['vue'] },
  },
})
const mod = { exports: {} }
new Function('module', 'exports', 'require', built[0].output[0].code)(mod, mod.exports, createRequire(import.meta.url))
const key = 'm20-v2-settings-pending'
const scans = '/api/rfid/scans'
const idle = { online: true, deviceId: 'reader1', job: null }
const job = (state, id = 'S1') => ({ id, deviceId: 'reader1', state, expiresAt: new Date(Date.now() + 30000).toISOString() })
const gates = { front: true, rear: false, lowlight: true }
const payload = { yolo: true, cameras: gates }
const armed = { ...payload, detectorReady: { ...gates, lowlight: false } }
const automatic = { enabled: true, serverManaged: false }

async function fixture(t, pending) {
  const storage = memoryStorage()
  if (pending) storage.setItem(key, JSON.stringify(pending))
  const old = { sessionStorage: globalThis.sessionStorage, fetch: globalThis.fetch }
  const writes = []
  const api = {
    current: idle,
    post: () => Response.json({ error: '模拟超时' }, { status: 408 }),
    writes, storage,
  }
  const reads = {
    '/api/system/health': { status: 'UP' },
    '/api/robot/status': { reachable: true, stale: false },
    '/api/rfid/status': { online: true, status: 'WAITING' },
    '/api/map/available': [],
  }
  Object.assign(globalThis, {
    sessionStorage: storage,
    async fetch(path, init) {
      if (init.method === 'POST') {
        writes.push({ path, id: init.headers.get('X-Request-Id'), body: init.body && JSON.parse(init.body) })
        return api.post()
      }
      if (path === scans + '/current') {
        if (typeof api.current === 'function') return api.current()
        return Response.json(api.current)
      }
      return Object.hasOwn(reads, path) ? Response.json(reads[path]) : new Response(null, { status: 204 })
    },
  })
  const store = mod.exports.createConsoleStore()
  t.after(() => { store.stop(); Object.assign(globalThis, old) })
  await store.refresh()
  api.store = store
  return api
}

test('手持机无效、离线、忙碌或过期时连直接下发也被阻止，活动巡检只限制配置', async t => {
  const { store, writes } = await fixture(t)
  for (const value of [
    null, { online: true }, { ...idle, online: false }, { ...idle, job: { state: 'QUEUED' } },
    ...['QUEUED', 'SCANNING', 'RUNNING', 'UNKNOWN'].map(state => ({ ...idle, job: job(state) })),
  ]) {
    store.rfidConnection.accept(value)
    assert.ok(store.settingsBlock('scan'))
    assert.equal(await store.writeSettings('scan'), null)
  }
  store.rfidConnection.accept(idle)
  store.rfidConnection.updatedAt -= 16000
  assert.equal(await store.writeSettings('scan'), null)
  store.rfidConnection.accept(idle)
  store.task.accept({ status: 'RUNNING' })
  assert.equal(store.settingsBlock('scan'), '')
  assert.ok(store.settingsBlock('detection'))
  assert.equal(writes.length, 0)
})

test('预先发出的空闲读取迟到及无关任务都不能解除已受理回执，匹配终态再放开', async t => {
  const api = await fixture(t)
  const { store, writes } = api
  const hold = Promise.withResolvers()
  api.current = () => hold.promise
  const old = store.refresh()
  api.post = () => Response.json(job('QUEUED'))
  await Promise.all([store.writeSettings('scan'), store.writeSettings('scan')])
  assert.equal(writes.length, 1)
  assert.equal(store.settingsFeedback.scan.error, '')
  assert.equal(writes[0].path, scans)
  assert.equal(writes[0].body, undefined)
  assert.ok(writes[0].id)
  assert.equal(store.scanStatus().requestId, writes[0].id)
  assert.equal(store.scanStatus().job.id, 'S1')
  assert.ok(store.settingsBlock('scan'))
  api.current = { ...idle, job: job('SCANNING') }
  hold.resolve(Response.json(idle))
  await old
  await store.refresh()
  assert.match(store.scanStatus().text, /正在扫描/)
  for (const current of [idle, { ...idle, job: job('COMPLETED', 'other') }, { ...idle, job: { ...job('SCANNING'), expiresAt: '2020-01-01T00:00:00Z' } }]) {
    api.current = current
    await store.refresh()
    assert.ok(store.scanStatus().needsReview)
    assert.ok(store.settingsBlock('scan'))
    assert.equal(store.releaseUncertainScan(true), false)
  }
  api.current = { ...idle, job: job('TIMEOUT') }
  await store.refresh()
  assert.equal(store.settingsBlock('scan'), '')
  assert.match(store.scanStatus().text, /超时/)
  assert.equal(writes.length, 1)
})

test('已受理任务被服务端清除，其他设置回包不覆盖跟踪，人工核对空闲后可解除', async t => {
  const api = await fixture(t)
  const { store, writes } = api
  api.post = () => Response.json(job('QUEUED'))
  await store.writeSettings('scan')
  await store.refresh()
  api.post = () => Response.json(automatic)
  await store.writeSettings('rfid', { enabled: true })
  assert.equal(store.settingsOperation.kind, 'rfid')
  assert.equal(store.scanStatus().tracking, true)
  api.current = { online: true, job: null } // No deviceId field on older receivers.
  await store.checkScan()
  assert.equal(store.canReleaseUncertainScan(), true)
  api.current = { ...idle, deviceId: 'other' }
  await store.refresh()
  assert.equal(store.canReleaseUncertainScan(), false)
  api.current = { online: true, job: null }
  await store.checkScan()
  assert.equal(store.releaseUncertainScan(false), false)
  assert.equal(store.releaseUncertainScan(true), true)
  assert.equal(store.settingsBlock('scan'), '')
  assert.equal(store.settingsFeedback.rfid.message, '自动 RFID 设置已应用')
  assert.equal(writes.length, 2)
})

test('扫描失败不回显后端卡号和姓名，401 通知清除明细和两份草稿', async t => {
  const api = await fixture(t)
  const { store } = api
  const privateData = { message: '测试姓名，A01E0F' }
  for (const status of [403, 401, 503]) {
    api.post = () => Response.json(privateData, { status })
    await store.writeSettings('scan')
    assert.doesNotMatch(store.settingsOperation.error + store.settingsFeedback.scan.error, /测试姓名|A01E0F/)
    assert.match(store.settingsOperation.error, new RegExp('HTTP ' + status))
  }
  assert.equal(store.rfid.data, null)
  assert.equal(store.settingsUnauthorizedVersion, 1)
  assert.equal(store.settingsOperation.uncertain, true)
  await store.checkScan()
  assert.equal(store.canReleaseUncertainScan(), true)
  store.settingsUnauthorized()
  assert.equal(store.canReleaseUncertainScan(), false)
  assert.equal(store.settingsUnauthorizedVersion, 2)
})

test('换号中断核对，不丢提交记录，迟到的空闲响应不能跨账号解除等待', async t => {
  const api = await fixture(t)
  const { store, storage } = api
  const posting = Promise.withResolvers()
  api.post = () => posting.promise
  const action = store.writeSettings('scan')
  const original = storage.getItem(key)
  store.invalidateSettingsChecks()
  assert.equal(store.settingsOperation.pending, true)
  posting.resolve(Response.json({}, { status: 503 }))
  await action
  const old = Promise.withResolvers()
  api.current = () => old.promise
  const checking = store.checkScan()
  assert.equal(store.scanChecking, true)
  store.invalidateSettingsChecks()
  assert.equal(store.scanChecking, false)
  api.current = { ...idle, job: job('SCANNING') }
  await store.checkScan()
  old.resolve(Response.json(idle))
  await checking
  assert.equal(store.settingsOperation.uncertain, true)
  assert.equal(store.settingsUnauthorizedVersion, 0)
  assert.equal(storage.getItem(key), original)
  assert.match(store.scanStatus().text, /正在扫描/)
  assert.equal(store.releaseUncertainScan(true), false)
})

test('未决扫描只允许同设备的有效人工核对，失败、排队、换机和新版读取撤销原资格', async t => {
  const api = await fixture(t)
  const { store, writes, storage } = api
  await store.writeSettings('scan')
  assert.equal(store.settingsOperation.uncertain, true)
  await store.refresh()
  assert.equal(store.canReleaseUncertainScan(), false)
  for (const current of [
    { ...idle, job: job('SCANNING') }, { ...idle, job: job('QUEUED') },
    { ...idle, deviceId: 'other' }, { ...idle, online: false }, { ...idle, job: {} },
    () => Response.json({}, { status: 503 }),
  ]) {
    api.current = idle
    await store.checkScan()
    assert.equal(store.canReleaseUncertainScan(), true)
    api.current = current
    await store.refresh()
    assert.equal(store.releaseUncertainScan(true), false)
    assert.ok(storage.getItem(key))
  }
  api.current = idle
  await store.checkScan()
  store.beginSettingsRead('scan')
  assert.equal(store.canReleaseUncertainScan(), false)
  api.current = { ...idle, job: job('COMPLETED') }
  await store.checkScan()
  assert.ok(store.releaseUncertainScan(true))
  assert.equal(storage.getItem(key), null)
  assert.equal(writes.length, 1)
})

test('设置按白名单提交并比对，差异回包、后台管理和拒绝都不报告成功', async t => {
  const api = await fixture(t)
  const { store, writes, storage } = api
  api.post = () => Response.json({ ...armed, yolo: false })
  const result = await store.writeSettings('detection', { ...armed, cameras: { ...gates, extra: true } })
  assert.equal(result.yolo, false)
  assert.deepEqual(writes[0].body, payload)
  assert.ok(store.settingsFeedback.detection.mismatch)
  assert.equal(store.settingsFeedback.detection.message, '')
  assert.equal(store.settingsOperation.uncertain, false)
  assert.equal(storage.getItem(key), null)
  api.post = () => Response.json({ ...automatic, serverManaged: true })
  await store.writeSettings('rfid', automatic)
  assert.deepEqual(writes[1].body, { enabled: true })
  assert.match(store.settingsFeedback.rfid.error, /后台管理/)
  assert.equal(store.settingsFeedback.rfid.message, '')
  api.post = () => Response.json(armed)
  await store.writeSettings('detection', payload)
  assert.equal(store.settingsFeedback.detection.message, '检测设置已应用')
  assert.ok(store.settingsFeedback.rfid.error)
  api.post = () => Response.json({ message: '无权限' }, { status: 403 })
  await store.writeSettings('detection', payload)
  assert.match(store.settingsFeedback.detection.error, /403/)
  assert.equal(store.settingsFeedback.detection.message, '')
  assert.equal(store.settingsOperation.uncertain, false)
})

test('旧版未决设置缺请求体，核对失败、冲突、错种类、超期和记录变更都不能解锁', async t => {
  const { store, storage, writes } = await fixture(t, { requestId: 'before', kind: 'detection' })
  const op = store.settingsOperation
  const verify = () => store.confirmSettingsRead('detection', armed, store.beginSettingsRead('detection'))
  assert.equal(op.payload, null)
  store.confirmSettingsRead('rfid', automatic, op.version)
  assert.equal(store.canReleaseSettings(), false)
  verify()
  assert.deepEqual(op.checkedValue, armed)
  const previous = op.version
  store.invalidateSettingsChecks()
  store.confirmSettingsRead('detection', armed, previous)
  assert.equal(store.canReleaseSettings(), false)
  assert.equal(op.uncertain, true)
  verify()
  const current = op.version
  store.beginSettingsRead('detection')
  store.confirmSettingsRead('detection', armed, current)
  assert.equal(store.canReleaseSettings(), false)
  for (const changed of [null, {}, { ...armed, yolo: false }]) {
    verify()
    assert.equal(store.canReleaseSettings(), true)
    store.observeSettingsRead('detection', changed)
    assert.equal(store.releaseSettings(true), false)
    assert.equal(op.checkedValue, null)
  }
  verify()
  const realNow = Date.now
  const advanced = realNow() + 16000
  Date.now = () => advanced
  try { assert.equal(store.releaseSettings(true), false) } finally { Date.now = realNow }
  verify()
  storage.setItem(key, JSON.stringify({ requestId: 'newer', kind: 'detection' }))
  assert.equal(store.releaseSettings(true), false)
  assert.equal(JSON.parse(storage.getItem(key)).requestId, 'newer')
  assert.equal(writes.length, 0)
})

test('无效回包或无法清除请求记录时继续保留人工核对', async t => {
  const api = await fixture(t)
  const { store, storage } = api
  api.post = () => Response.json({ ...payload, detectorReady: { front: true } })
  await store.writeSettings('detection', payload)
  assert.ok(store.settingsOperation.uncertain)
  assert.ok(storage.getItem(key))
  store.confirmSettingsRead('detection', armed, store.beginSettingsRead('detection'))
  assert.equal(store.releaseSettings(true), true)
  api.post = () => Response.json(armed)
  storage.removeItem = () => {}
  await store.writeSettings('detection', payload)
  assert.equal(store.settingsOperation.uncertain, true)
  assert.equal(store.settingsFeedback.detection.message, '')
  assert.ok(storage.getItem(key))
})
