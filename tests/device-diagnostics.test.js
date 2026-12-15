import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { nextTick, reactive, ref, h } from 'vue'
import { build } from 'vite'
import vue from '@vitejs/plugin-vue'
import { content, flatten, host, renderer } from './vueHost.js'

// Mount the real diagnostics with an in-memory clock, resources and read-only transport.
const entry = process.cwd() + '/tests/virtual-device-diagnostics.js'
const result = await build({
  configFile: false, envFile: false, logLevel: 'error',
  define: {
    'import.meta.env.VITE_M20_BACKEND_ID': '"station"',
    'import.meta.env.VITE_M20_DEVICE_ID': '"unit-07"',
    'import.meta.env.VITE_M20_VERIFIED': '"integration,diagnostics"',
  },
  plugins: [{
    name: 'diagnostic-harness',
    resolveId(id) { return id === entry ? entry : null },
    load(id) {
      if (id === entry) return [
        "export { default as Device } from '/src/m20-console/DeviceDiagnostics.vue'",
        "export { consoleKey } from '/src/m20-console/store.ts'",
        "export { createResource } from '/src/m20-console/polling.ts'",
        "export { createRfidAccess } from '/src/m20-console/rfidAccess.ts'",
        "export { rfidDiagnostics } from '/src/m20-console/rfidDiagnostics.ts'",
        "export { deploymentInfo } from '/src/m20-console/capabilities.ts'",
        "export { deviceTimeText, receiptDelta } from '/src/m20-console/deviceTime.ts'",
      ].join('\n')
    },
  }, vue()],
  build: {
    write: false, minify: false, lib: { entry, formats: ['cjs'] },
    rollupOptions: { external: ['vue', 'lucide-vue-next'] },
  },
})
const mod = { exports: {} }
new Function('module', 'exports', 'require', result[0].output[0].code)(mod, mod.exports, createRequire(import.meta.url))
const { Device, consoleKey, createResource, createRfidAccess, rfidDiagnostics, deviceTimeText } = mod.exports

function mount(t) {
  const access = createRfidAccess()
  const store = reactive({
    health: createResource(), robot: createResource(), detections: createResource(),
    rfidConnection: createResource(), rfid: access.reading,
  })
  const now = ref(Date.now())
  const root = host('root')
  const app = renderer.createApp(() => h(Device, { now: now.value }))
  app.provide(consoleKey, store)
  app.mount(root)
  t.after(() => app.unmount())
  const section = name => content(flatten(root).find(n => n.props['data-testid'] === 'device-' + name))
  const stamp = (offset = 0) => new Date(now.value + offset).toISOString()
  const calls = []
  let report
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    calls.push([path, init.method || 'GET'])
    return report instanceof Response ? report.clone() : Response.json(report)
  })
  t.after(() => assert.ok(calls.every(([path, method]) => path === '/api/rfid/status' && method === 'GET')))
  const receive = async data => {
    report = data
    await access.refresh()
    return rfidDiagnostics(store.rfid, store.rfidConnection, now.value)
  }
  return { root, store, now, stamp, section, receive }
}

test('设备页合并确认为未配置的原因，逐项恢复，只显示受控部署标识和诊断入口', async t => {
  const { root, store, section, stamp } = mount(t)
  assert.match(content(root), /正在读取/)
  for (const resource of Object.values(store)) resource.fail('HTTP 503：M20 后端未配置')
  store.rfid.fail('读卡数据不可用 · HTTP 503')
  await nextTick()
  assert.equal(content(root).split('M20 后端未配置').length, 2)
  assert.match(section('unconfigured'), /网关、机器人、检测、手持机状态暂不可用/)
  assert.match(content(root), /部署设备标识 unit-07.*部署后端标识 station/)
  const links = flatten(root).filter(node => node.tagName === 'A')
  assert.deepEqual(links.map(link => link.props.href), ['/legacy-open/#integration', '/legacy-open/internal.html'])
  for (const link of links) assert.equal(link.props.rel, 'noopener noreferrer')
  store.health.accept({ status: 'UP', mode: 'MOCK', time: stamp(), controlEnabled: false })
  store.robot.fail('HTTP 403：秘密姓名')
  store.rfidConnection.fail('请求超时，结果未知')
  await nextTick()
  assert.match(section('service'), /网关在线.*服务未开放控制.*机器人状态未知.*无权查看/)
  assert.match(section('rfid'), /手持机连接未知.*读取超时/)
  assert.match(section('unconfigured'), /检测状态暂不可用/)
  assert.doesNotMatch(content(root), /秘密姓名|机器人离线|0%/)
})

test('可达性、时间与读数分别校验，失败和未授权都不能恢复占位反馈', async t => {
  const { store, now, section, stamp } = mount(t)
  const current = { reachable: true, stale: false, observedAt: stamp(), localizationReady: true, navigationReady: false, batteryPercent: 68 }
  store.health.accept({ status: 'UP', mode: 'GATEWAY', time: stamp() })
  store.robot.accept({ ...current, errorCode: '0x2302' })
  await nextTick()
  assert.match(section('service'), /机器人可达.*0x2302/)
  assert.match(section('telemetry'), /定位就绪导航未就绪电量68%/)
  store.robot.accept({ ...current, reachable: false, stale: true, batteryPercent: 0, errorCode: 'TIMEOUT' })
  await nextTick()
  assert.match(section('service'), /本次检查不可达.*已失效.*通信超时/)
  assert.match(section('telemetry'), /检查时间.*上次电量 68%/)
  assert.doesNotMatch(section('telemetry'), /0%|就绪/)
  store.robot.fail('HTTP 401：账号无效')
  await nextTick()
  assert.doesNotMatch(section('telemetry'), /68%/)
  store.robot.fail('HTTP 503：服务异常')
  await nextTick()
  assert.doesNotMatch(section('telemetry'), /68%/)
  assert.match(section('service'), /机器人状态未知.*读取失败/)
  store.robot.accept({ ...current, observedAt: stamp(-3600000) })
  await nextTick()
  assert.match(section('telemetry'), /上次电量 68% · 已过期/)
  assert.match(section('service'), /当前可达性待核对/)
  store.robot.accept({ ...current, observedAt: null })
  await nextTick()
  assert.match(section('service'), /服务报告可达，时间未提供/)
  store.robot.accept({ ...current, observedAt: stamp(3600000) })
  await nextTick()
  assert.match(section('telemetry'), /时间待核对/)
  store.robot.accept(current)
  now.value += 16000
  await nextTick()
  assert.match(section('service'), /网关状态未知.*页面未及时更新.*机器人状态未知/)
  assert.doesNotMatch(section('telemetry'), /定位就绪/)
})

test('零占位、越界和单路缺失只影响本项，服务原文不可见', async t => {
  const { root, store, section, stamp } = mount(t)
  const current = { reachable: true, stale: false, observedAt: stamp(), localizationReady: true, errorCode: '敏感内容' }
  for (const value of [135, -1, '20', null]) {
    store.robot.accept({ ...current, batteryPercent: value })
    await nextTick()
    assert.match(section('telemetry'), /定位就绪导航未知电量电量数据异常/)
  }
  store.robot.accept({ ...current, batteryPercent: 0 })
  await nextTick()
  assert.match(section('telemetry'), /服务返回 0%，有效性待核对/)
  store.robot.accept({ ...current, batteryPercent: 0, batteries: [{ percent: 0, observedAt: stamp() }] })
  await nextTick()
  assert.match(section('telemetry'), /电量0%/)
  store.robot.accept({ ...current, batteryPercent: 100 })
  store.detections.accept({ enabled: true, ttlSeconds: 60, updatedAt: stamp(), items: [], detectorReady: { front: true, rear: false } })
  await nextTick()
  assert.match(section('telemetry'), /电量100%/)
  assert.match(section('detection'), /前摄检测端就绪后摄检测端未就绪微光状态待核对/)
  assert.doesNotMatch(content(root), /敏感内容/)
})

test('手持机连接、扫描任务和上报独立判断，时间明确使用北京时间', async t => {
  const { store, receive, stamp, section } = mount(t)
  const connection = store.rfidConnection
  connection.accept({ online: true, job: null })
  await receive({ online: false, status: 'WAITING' })
  assert.match(section('rfid'), /手持机在线.*当前无扫描任务.*最近心跳 未提供.*等待读数/)
  for (const job of [undefined, {}, { id: '秘密', state: 'RUNNING' }]) {
    connection.accept({ online: true, job })
    await nextTick()
    assert.match(section('rfid'), /扫描状态待核对/)
    assert.doesNotMatch(section('rfid'), /秘密|无扫描任务/)
  }
  connection.accept({ online: true, job: { id: '秘密', deviceId: '卡号', state: 'SCANNING', expiresAt: stamp(30000) } })
  const expired = await receive({ online: false, status: 'TAG_FOUND', epc: 'AE0F', receivedAt: stamp(-900000) })
  assert.match(expired.connection, /手持机在线.*正在扫描/)
  assert.match(expired.latest, /上次读数已过期/)
  connection.fail('HTTP 503：服务异常')
  const unknown = await receive({ online: true, status: 'NO_TAG_DETECTED' })
  assert.match(unknown.connection, /连接未知/)
  assert.match(unknown.latest, /未读到标签/)
  assert.doesNotMatch(section('rfid'), /手持机离线/)
  const invalid = await receive({ online: true, status: 'NO_TAG_DETECTED', tags: [{ epc: 'AE0F' }] })
  assert.doesNotMatch(invalid.latest, /未读到/)
  const midnight = '2026-12-11T16:00:00Z'
  const now = Date.parse(midnight)
  assert.equal(deviceTimeText(midnight, now), '2026/12/12 00:00:00')
  for (const invalid of ['2026-02-29T00:00:00Z', '2026-12-11T00:00:00', 'bad', '2026-12-12T00:00:00Z']) {
    assert.equal(deviceTimeText(invalid, now), '时间待核对')
  }
})

test('RFID 跨批、缺损、缺时间与去重口径严格区分，失败不沿用昨日身份', async t => {
  const { root, store, receive, stamp } = mount(t)
  store.rfidConnection.accept({ online: true, job: null })
  const tag = { epc: 'AE0F', matchStatus: 'REGISTERED', person: { active: true, name: '秘密' } }
  const response = { online: true, status: 'MULTIPLE_TAGS', receivedAt: stamp(), tags: [tag, { ...tag, epc: 'BE0F' }, { ...tag, epc: 'CDE' }] }
  const valid = await receive(response)
  assert.match(valid.report, /本次返回 3 条/)
  assert.match(valid.latest, /最新批次 · E0F 去重 2 个/)
  const earlier = { ...tag, receivedAt: stamp(-10000) }
  const broken = await receive({ ...response, tags: [earlier, earlier, { receivedAt: stamp() }] })
  assert.match(broken.report, /本次返回 3 条，可核实 2 条，1 条待核对/)
  assert.match(broken.latest, /最新批次 E0F 数量待核对/)
  assert.doesNotMatch(broken.latest, /0 个|未读到/)
  assert.doesNotMatch(content(root) + JSON.stringify(store.rfid), /秘密|AE0F|BE0F/)
  const undated = await receive({ ...response, receivedAt: null, tags: [tag, tag] })
  assert.match(undated.report, /去重 1 个.*批次时间未提供/)
  assert.doesNotMatch(undated.latest, /最新/)
  const other = await receive({ ...response, tags: [{ epc: 'CDE' }] })
  assert.match(other.latest, /E0F 去重 0 个/)
  for (const seconds of [120, 121]) {
    const result = await receive({ ...response, observedAt: stamp(-seconds * 1000) })
    assert.equal(result.timingWarning, seconds === 121)
  }
  const denied = await receive(Response.json({ error: '秘密' }, { status: 403 }))
  assert.doesNotMatch(denied.latest, /未读到|登记|0 个/)
  assert.match(denied.report, /无权查看/)
})

test('deployment declarations are bounded, scoped to named features and independent of version labels', t => {
  const { deploymentInfo, receiptDelta } = mod.exports
  const { section } = mount(t)
  assert.match(section('deployment'), /前端构建声明.*设备版本 待核实.*后端版本 待核实.*2 \/ 8 项/)
  for (const [backend, device] of [['', 'unit'], ['build', ' '], ['secret-auth', 'unit'], ['build', 'unknown/id']]) {
    const info = deploymentInfo(backend, device, 'charge,posture,schedule,diagnostics')
    assert.ok(info.missing)
    assert.ok(info.capabilities.every(c => !c.enabled))
  }
  const info = deploymentInfo('build', 'unit', 'charge,charge, typo, diagnostics', '0.1.0-SNAPSHOT', '106_v1.0_v2.0_0728')
  assert.equal(info.backendVersion, '0.1.0-SNAPSHOT')
  assert.equal(info.deviceVersion, '106_v1.0_v2.0_0728')
  assert.equal(info.unknown, true)
  assert.deepEqual(info.capabilities.filter(c => c.enabled).map(c => c.key), ['charge', 'diagnostics'])
  assert.equal(info.enabled('typo'), false)
  assert.equal(deploymentInfo('build', 'unit', '', '1', '2').enabled('charge'), false)
  const stamp = '2026-12-15T11:11:59+08:00'
  assert.equal(receiptDelta(stamp, Date.parse(stamp) + 34), '34 毫秒')
  assert.equal(receiptDelta(stamp, Date.parse(stamp) - 34), '−34 毫秒')
  assert.equal(receiptDelta('', 1234), '无法计算')
})
