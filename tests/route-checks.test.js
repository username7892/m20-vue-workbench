import test from 'node:test'
import assert from 'node:assert/strict'
import { gridBounds, outsidePoints, configConflicts, samePointActions } from '../src/shared/routeChecks.js'

test('route coordinates respect the rotated grid origin, cell size and finite edges', () => {
  const grid = { widthCells: 20, heightCells: 10, resolution: 0.1, originX: 2, originY: 3, originYaw: Math.PI / 2 }
  const points = [{ x: 2, y: 3 }, { x: 1, y: 5 }, { x: 2.01, y: 4 }, { x: 1, y: NaN }]
  assert.deepEqual(outsidePoints(gridBounds(grid), points), ['P3', 'P4'])
  assert.equal(gridBounds({ ...grid, resolution: 0 }), null)
  assert.equal(gridBounds({ ...grid, originYaw: null }), null)
})

test('legacy conflicts are reported in ranges, re-evaluated after local edits and never fixed implicitly', () => {
  const points = Array.from({ length: 13 }, (_, i) => ({ navigationMode: 1, speed: i < 3 ? 1 : 0 }))
  assert.match(configConflicts(points)[0], /10 点，P4–P13/)
  assert.equal(points[3].speed, 0)
  points[4].speed = 1
  assert.match(configConflicts(points)[0], /9 点，P4、P6–P13/)
  for (const p of points) p.speed = 1
  assert.deepEqual(configConflicts(points), [])
  points[1].pointTask = { manualApproval: true }
  assert.match(configConflicts(points)[0], /人工确认.*P2/)
})

test('readback detects changes to actions, point order, waits or approvals', () => {
  const search = { pointTask: { action: 'SCAN_SEEK' } }
  const charge = { pointTask: { action: 'CHARGE' } }
  assert.ok(samePointActions([search], [structuredClone(search)]))
  assert.equal(samePointActions([search], [charge]), false)
  assert.equal(samePointActions([search, charge], [charge, search]), false)
  assert.equal(samePointActions([search], []), false)
  for (const extra of [{ waitMs: 200 }, { manualApproval: true }]) {
    assert.equal(samePointActions([search], [{ pointTask: { ...search.pointTask, ...extra } }]), false)
  }
})
