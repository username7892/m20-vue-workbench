import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { build } from 'vite'

// Exercise the shared poller in memory, including obsolete fetches whose mock
// transport deliberately ignores abort signals.
const built = await build({
  configFile: false, envFile: false, logLevel: 'silent',
  build: { write: false, lib: { entry: 'src/m20-console/store.ts', formats: ['es'] } },
})
const code = (Array.isArray(built) ? built[0] : built).output[0].code
const { createConsoleStore } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
const me = '/api/personnel-auth/me'
const status = '/api/rfid/status'
const now = new Date().toISOString()
const account = { username: 'test', role: 'VIEWER', canReadRfidDetails: true }
const reading = {
  online: true, status: 'TAG_FOUND', receivedAt: now, epc: 'ABCE0F',
  matchStatus: 'REGISTERED', person: { active: true, name: '示例姓名' },
}
const privateData = /ABCE0F|DEFE0F|示例姓名|旧账号|CAFE0F/
const anonymous = store => assert.doesNotMatch(JSON.stringify(store.rfid), privateData)

function fixture(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  const calls = []
  const reads = {
    [me]: account, [status]: reading, '/api/rfid/scans/current': { online: true, job: null },
    '/api/detections': { items: [{ id: '1', camera: 'front', safetyStatus: 'NO_HELMET', observedAt: now, receivedAt: now }] },
  }
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem: () => null } })
  t.mock.method(globalThis, 'fetch', async (path, init = {}) => {
    calls.push({ path, method: init.method || 'GET' })
    const value = await reads[path]
    if (value instanceof Response) return value.clone()
    return value ? Response.json(value) : new Response(null, { status: 204 })
  })
  const store = createConsoleStore()
  let detail, identity
  const observe = () => store.observeRfidDetails((value, result) => {
    detail = value
    if (result) identity = result
  })
  t.after(() => {
    store.stop()
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original)
    else delete globalThis.sessionStorage
    assert.ok(calls.every(({ path, method }) => path !== '/api/rfid/people' && method === 'GET'))
  })
  return { store, reads, calls, observe, detail: () => detail, identity: () => identity }
}

test('RFID public state is anonymous, and editing roles alone never grant read access', async t => {
  const { store, reads, calls, observe, detail, identity } = fixture(t)
  await store.refresh()
  assert.equal(store.rfid.data.latestCount, 1)
  assert.equal(store.rfid.data.latestStatus, '已登记')
  assert.ok(!calls.some(call => call.path === me))
  anonymous(store)
  const waiting = Promise.withResolvers()
  reads[me] = waiting.promise
  const leave = observe()
  assert.equal(detail(), null)
  waiting.resolve({ username: 'test', role: 'ADMIN' })
  await tick()
  assert.equal(detail(), null)
  assert.match(identity().notice, /匿名/)
  for (const user of [
    { ...account, active: false }, { ...account, canReadRfidDetails: 'true' },
    { ...account, role: 'OTHER' }, { ...account, username: '' }, { ...account, canReadRfidDetails: false },
    ...[401, 403, 503].map(status => Response.json({ message: '示例姓名 ABCE0F' }, { status })),
  ]) {
    reads[me] = user
    await store.refresh()
    assert.equal(detail(), null)
    anonymous(store)
  }
  reads[me] = { ...account, canBindRfid: true }
  await store.refresh()
  assert.equal(detail().rows[0].epc, 'ABCE0F')
  assert.equal(detail().rows[0].name, '示例姓名')
  assert.equal(detail().canBind, false)
  anonymous(store)
  reads[status] = { ...reading, status: 'MULTIPLE_TAGS', tags: [
    { epc: 'ABCE0F', matchStatus: 'REGISTERED' }, { epc: 'DEFE0F', matchStatus: 'UNREGISTERED' },
  ] }
  await store.refresh()
  assert.deepEqual(detail().rows.map(row => row.epc), ['ABCE0F', 'DEFE0F'])
  assert.equal(store.rfid.data.latestCount, 2)
  assert.match(store.rfid.data.latestStatus, /1 已登记.*1 未登记/)
  anonymous(store)
  reads[me] = Response.json({}, { status: 401 })
  await store.refresh()
  assert.equal(detail(), null)
  reads[me] = account
  await store.refresh()
  assert.ok(detail())
  leave()
  assert.equal(detail(), null)
  const checks = calls.filter(call => call.path === me).length
  await store.refresh()
  assert.equal(calls.filter(call => call.path === me).length, checks)
  anonymous(store)
})

test('account reset invalidates pending reads without dropping acknowledgment or pending settings', async t => {
  const { store, reads, observe, detail, identity } = fixture(t)
  const firstCheck = Promise.withResolvers()
  reads[me] = firstCheck.promise
  observe()
  store.resetRfidAccess()
  reads[me] = account
  await store.refresh()
  firstCheck.resolve(Response.json({}, { status: 401 }))
  await tick()
  assert.equal(detail().rows[0].name, '示例姓名')
  assert.equal(identity().username, 'test')
  store.acknowledgeHelmetAlert()
  store.settingsOperation.uncertain = true
  const pending = Promise.withResolvers()
  reads[status] = pending.promise
  const rejected = store.refresh()
  await tick()
  assert.equal(detail(), null)
  store.resetRfidAccess()
  assert.equal(store.rfid.data, null)
  assert.equal(store.helmetAlert.acknowledged, true)
  assert.equal(store.settingsOperation.uncertain, true)
  reads[status] = reading
  reads[me] = { ...account, username: 'other', canReadRfidDetails: false }
  const leave = observe()
  await tick()
  pending.resolve({ ...reading, person: { active: true, name: '旧账号' }, epc: 'CAFE0F', matchStatus: 'UNREGISTERED' })
  await rejected
  assert.equal(detail(), null)
  assert.equal(store.rfid.data.latestStatus, '已登记')
  anonymous(store)
  reads[me] = account
  reads[status] = Response.json({ message: '示例姓名 ABCE0F' }, { status: 403 })
  await store.refresh()
  assert.equal(detail(), null)
  assert.match(store.rfid.error, /HTTP 403/)
  anonymous(store)
  leave()
})
