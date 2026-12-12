import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'

const built = await build({
  configFile: false, envFile: false, logLevel: 'silent',
  build: { write: false, lib: { entry: 'src/m20-console/detectionStatus.ts', formats: ['es'] } },
})
const code = built[0].output.find(item => item.type === 'chunk').code
const { createAlertHistory, evaluateDetections } =
  await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))

const clock = Date.parse('2026-05-15T00:00:00+08:00')
const at = delta => new Date(clock + delta).toISOString()
const item = { id: 'frame-1', camera: 'front', observedAt: at(-1100), receivedAt: at(-1000), safetyStatus: 'NO_HELMET' }
const data = { enabled: true, localizationReady: true, updatedAt: at(0), ttlSeconds: 5, items: [item] }
function evaluate(changes = {}, elapsed = 0) {
  return evaluateDetections({
    data: { ...data, ...changes }, error: '', loading: false, stale: false, updatedAt: clock,
  }, clock + elapsed)
}

test('source freshness and item freshness expire separately with no new response', () => {
  assert.match(evaluate({}, 3999).text, /前摄未戴安全帽 1 个目标/)
  assert.match(evaluate({}, 4000).text, /已过期目标/)
  assert.equal(evaluate({}, 4000).currentKeys.size, 0)
  assert.equal(evaluate({}, 5000).status, '检测数据过期')
  for (const ttlSeconds of [null, 0, -1, Infinity, '5', NaN]) {
    const result = evaluate({ ttlSeconds })
    assert.equal(result.currentKeys.size, 0)
    assert.match(result.status, /有效期/)
  }
  assert.match(evaluate({ updatedAt: at(1) }).status, /时间待核对/)
  assert.match(evaluate({ updatedAt: '2026-05-15T00:00:00' }).status, /时间待核对/)
  assert.match(evaluate({ yoloEnabled:false }).status, /检测未启用/)
  assert.match(evaluate({ items: undefined }).status, /数据异常/)
})

test('a stopped, incomplete or unknown camera never overrides trusted alerts or leaks its raw ID', () => {
  const suspect = { ...item, camera: 'SENSITIVE' }
  const other = { ...item, camera: 'rear' }
  const first = { ...item, safetyStatus: 'HELMET' }
  const result = evaluate({
    localizationReady: false, detectorReady: { front: true, rear: false },
    items: [null, suspect, first, item, other, item],
  })
  assert.match(result.text, /前摄未戴安全帽 1 个目标.*部分目标数据不完整.*定位未就绪.*后摄检测端未就绪.*微光状态待核对/)
  assert.doesNotMatch(result.text, /SENSITIVE/)
  assert.equal(result.currentKeys.size, 1)
  for (const change of [
    { cameraArmed: { front: false } }, { detectorReady: { rear: true } }, { stoppedCameras: ['front'] },
    { items: [suspect] }, { items: [{ ...item, id: '' }] },
  ]) {
    const check = evaluate(change)
    assert.equal(check.currentKeys.size, 0)
    assert.match(check.text, /未戴帽上报待核对/)
  }
})

test('bad timestamps and a later stopped source never advance the session watermark', () => {
  const read = createAlertHistory()
  const future = { ...item, receivedAt: at(3600000) }
  const invalid = { ...item, receivedAt: '2026-02-29T16:00:00Z' }
  const stopped = { ...item, camera: 'rear', receivedAt: at(0) }
  const settings = { ...data, stoppedCameras: ['rear'] }
  assert.equal(read({ ...settings, items: [null, future, invalid, stopped] }, clock), null)
  const initial = read({ ...settings, items: [future, stopped, item] }, clock)
  assert.equal(initial.source, '前摄')
  assert.equal(initial.simultaneous, 1)
  assert.equal(read({ ...settings, items: [item] }, clock), null)
  assert.equal(read({ ...settings, items: [{ ...item, receivedAt: at(-2000) }] }, clock), null)
  const latest = read({ ...settings, items: [{ ...item, receivedAt: at(-1) }] }, clock)
  assert.notEqual(latest.key, initial.key)
  assert.equal(latest.acknowledged, false)
})
