import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createM20RouteMaps } from './m20RouteMaps.js'

test('binding persists the selected revision, rejects stale writes and keeps the prior record', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'route-revisions-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const app = express()
  const catalog = { maps: ['A'], revisions: { A: 'rev1' } }
  const route = { id: 'R', version: 2, points: [{ x: 1, y: 1 }] }
  const grid = { widthCells: 2, heightCells: 2, originX: 0, originY: 0, originYaw: 0, resolution: 1, pixels: 'AAAAAA==' }
  app.get('/api/routes', (_, res) => res.json([route]))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  let duringGrid = () => {}
  app.use('/bindings', createM20RouteMaps({ M20_ROUTE_MAPS_DIRECTORY: directory }, origin,
    async () => catalog, async () => { duringGrid(); return grid }))
  const put = mapRevision => fetch(origin + '/bindings/R', { method: 'PUT',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ routeVersion: 2, mapKey: 'A', mapRevision }) })
  const read = async () => (await fetch(origin + '/bindings')).json()
  assert.equal((await put('rev1')).status, 200)
  route.points[0].x = 3
  assert.equal((await put('rev1')).status, 422)
  route.points[0] = { x: 1, y: 1, navigationMode: 1, speed: 2 }
  assert.equal((await put('rev1')).status, 422)
  route.points[0].speed = 1
  grid.originYaw = Math.PI
  assert.equal((await put('rev1')).status, 422)
  grid.originYaw = 0
  duringGrid = () => { catalog.revisions.A = 'rev2' }
  assert.equal((await put('rev1')).status, 409)
  duringGrid = () => { route.version++ }
  assert.equal((await put('rev2')).status, 409)
  route.version = 2
  duringGrid = () => {}
  for (const revision of ['rev1', '', undefined, null, 2]) assert.equal((await put(revision)).status, 409)
  assert.deepEqual(await read(), [{ routeId: 'R', mapKey: 'A', routeVersion: 2, mapRevision: 'rev1' }])
  assert.equal((await put('rev2')).status, 200)
  assert.equal((await read())[0].mapRevision, 'rev2')
})

test('catalog, pose and scan detect same-name asset replacement even with preserved mtime and size', async () => {
  const read = name => readFile(new URL(name, import.meta.url), 'utf8')
  const catalog = (await read('readM20MapAsset.py')).split("\nroot = Path(")[0]
  const scan = (await read('readM20LiveScan.py')).split('def transform_points')[0]
  const pose = (await read('readM20Odometry.sh')).split('def map_revision')[1].split('def receive')[0]
  execFileSync('python3', ['-c', catalog + '\n' + scan + '\ndef pose_revision' + pose + `
import tempfile
with tempfile.TemporaryDirectory() as MAP_ROOT:
    directory = Path(MAP_ROOT) / 'A'
    directory.mkdir()
    (directory.parent / 'active').symlink_to(directory)
    grid = directory / 'occ_grid.pgm'
    grid.write_bytes(b'1234')
    (directory / 'occ_grid.yaml').write_bytes(b'config')
    previous = map_revision(directory)
    assert previous == pose_revision(directory) == active_map()[1]
    replacement = directory / 'new'
    replacement.write_bytes(b'4321')
    stamp = grid.stat().st_mtime_ns
    os.utime(replacement, ns=(stamp, stamp))
    replacement.replace(grid)
    assert previous != map_revision(directory) == pose_revision(directory) == active_map()[1]
    (directory / 'full_cloud.pcd').write_bytes(b'cloud')
    assert map_revision(directory) == pose_revision(directory) == active_map()[1]
    grid.unlink()
    assert map_revision(directory) is None
`])
})
