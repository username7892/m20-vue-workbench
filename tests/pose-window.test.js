import test from 'node:test'
import assert from 'node:assert/strict'
import { createPoseWindow, poseProblem } from '../src/workbench/poseWindow.js'

const pose = { frame: 'map', mapId: 'A', mapRevision: 'v1', receivedAt: 100, x: -0.966, y: 0.751, z: -0.175 }
const catalog = { activeId: 'A', revisions: { A: 'v1' } }

test('pose overlay requires the active map, reference frame and a known matching revision', () => {
  assert.equal(poseProblem(pose, catalog), '')
  for (const item of [null, { ...pose, frame: 'odom' }, { ...pose, mapId: 'B' },
    { ...pose, mapRevision: null }, { ...pose, mapRevision: 'v2' }]) assert.ok(poseProblem(item, catalog))
  assert.ok(poseProblem(pose, { activeId: 'A' }))
})

test('30 second ranges keep raw positions and expire old extrema', () => {
  const series = createPoseWindow()
  series.push(pose)
  let summary
  for (let n = 1; n <= 300; n++) {
    summary = series.push({ ...pose, x: 0.064, y: 0.799, z: 0.169, receivedAt: 100 + n * 100 })
  }
  assert.equal(summary.count, 301)
  assert.deepEqual(Object.values(summary.stats).map(item => item.range.toFixed(3)), ['1.030', '0.048', '0.344'])
  assert.equal(series.samples()[0].x, pose.x)
  assert.equal(series.push({ ...pose, x: 0.064, receivedAt: 30200 }).stats.x.range, 0)
  series.clear()
  assert.deepEqual(series.samples(), [])
})

test('new map, revision, invalid frame, timestamp reversal and outages split series', () => {
  for (const change of [{ mapId: 'B' }, { mapRevision: 'v2' }, { receivedAt: 99 }, { receivedAt: 2600 }]) {
    const series = createPoseWindow()
    series.push(pose)
    assert.equal(series.push({ ...pose, ...change }).count, 1)
  }
  for (const invalid of [null, { ...pose, frame: 'other' }, { ...pose, x: NaN }, { ...pose, mapRevision: '' }]) {
    const series = createPoseWindow()
    series.push(pose)
    assert.equal(series.push(invalid), null)
    assert.equal(series.samples().length, 0)
  }
})
