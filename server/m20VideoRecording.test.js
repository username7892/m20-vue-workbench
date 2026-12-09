import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import test from 'node:test'
import express from 'express'
import { createM20VideoRecording } from './m20VideoRecording.js'

test('video recording packages the selected streams and preserves downloads across upgrades', { timeout: 6000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'm20-video-test-'))
  const prefix = '/api/workbench/video-recordings'
  const env = {
    M20_VIDEO_RECORDINGS_DIRECTORY: root,
    M20_VIDEO_RECORDING_RTSP_ORIGIN: 'rtsp://127.0.0.1:8555',
  }
  const spawned = []
  const spawnProcess = (_program, args) => {
    const child = new EventEmitter()
    child.stdout = new PassThrough()
    child.stdin = new PassThrough()
    child.stdin.resume()
    child.stdin.once('end', () => {
      child.stdout.end()
      child.emit('close', 0)
    })
    child.kill = () => child.stdin.end()
    writeFileSync(args.at(-1), 'mock MP4 data')
    spawned.push({ url: args[args.indexOf('-i') + 1], child })
    return child
  }
  async function listen(router) {
    const server = express().use(prefix, router).listen(0, '127.0.0.1')
    t.after(() => server.close())
    await once(server, 'listening')
    return `http://127.0.0.1:${server.address().port}`
  }

  try {
    const base = await listen(createM20VideoRecording(env, { spawnProcess }))
    const request = async (path = '', method = 'GET', body, origin = base) => fetch(origin + prefix + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })

    async function stopAndWait(recording, origin = base) {
      assert.equal((await request('/stop', 'POST', { id: recording.id }, origin)).status, 202)
      for (let attempt = 0; attempt < 100; attempt++) {
        const { recording: finished } = await (await request('', 'GET', undefined, origin)).json()
        if (finished.state !== 'finalizing') {
          assert.equal(finished.state, 'ready', finished.error)
          assert.deepEqual((await readdir(join(root, recording.id))).sort(), ['state.json', 'video.tar.gz'])
          return finished
        }
        await delay(20)
      }
      assert.fail('video archive did not finish packaging')
    }

    async function archiveContents(origin, recording) {
      const download = await fetch(origin + recording.downloadUrl)
      assert.equal(download.status, 200)
      assert.match(download.headers.get('content-disposition'), /attachment.*\.tar\.gz/)
      const file = join(root, 'browser-download.tar.gz')
      await writeFile(file, Buffer.from(await download.arrayBuffer()))
      const { stdout } = await promisify(execFile)('tar', ['-tzf', file])
      return stdout.trim().split('\n')
    }

    const initial = await (await request()).json()
    assert.equal(initial.recording, null)
    assert.deepEqual(initial.streams, [
      { id: 'lowlight', name: '微光相机', default: true },
      { id: 'front', name: '前摄', default: true },
      { id: 'rear', name: '后摄', default: false },
    ])
    for (const streamIds of [[], ['front', 'front'], ['detected'], 'front', null]) {
      assert.equal((await request('/start', 'POST', { streamIds })).status, 400)
    }
    assert.equal(spawned.length, 0)
    const start = await request('/start', 'POST')
    assert.equal(start.status, 202)
    const { recording } = await start.json()
    assert.equal(recording.state, 'starting')
    assert.deepEqual(recording.streamIds, ['lowlight', 'front'])
    assert.deepEqual(spawned.map(camera => camera.url), [
      'rtsp://127.0.0.1:8555/camera-lowlight',
      'rtsp://127.0.0.1:8555/camera-front',
    ])
    assert.equal((await request('/start', 'POST')).status, 409)
    assert.equal((await request('/stop', 'POST', { id: 'other-00000000-0000-4000-8000-000000000000' })).status, 409)
    spawned[0].child.stdout.write('frame=1\n')
    assert.equal((await (await request()).json()).recording.state, 'starting')
    spawned[1].child.stdout.write('frame=1\n')
    assert.equal((await (await request()).json()).recording.state, 'recording')

    const finished = await stopAndWait(recording)
    const manifest = join(root, recording.id, 'state.json')
    const previous = JSON.parse(await readFile(manifest, 'utf8'))
    delete previous.streamIds
    await writeFile(manifest, JSON.stringify(previous))

    const restarted = await listen(createM20VideoRecording(env, { spawnProcess }))
    const restored = (await (await request('', 'GET', undefined, restarted)).json()).recording
    assert.equal(restored.id, recording.id)
    assert.deepEqual(restored.streamIds, ['lowlight', 'front'])
    assert.deepEqual(await archiveContents(restarted, finished), ['lowlight.mp4', 'front.mp4'])

    const rearStart = await request('/start', 'POST', { streamIds: ['rear'] }, restarted)
    assert.equal(rearStart.status, 202)
    const { recording: rearRecording } = await rearStart.json()
    assert.deepEqual(rearRecording.streamIds, ['rear'])
    assert.equal(spawned.length, 3)
    assert.equal(spawned[2].url, 'rtsp://127.0.0.1:8555/camera-rear')
    spawned[2].child.stdout.write('frame=1\n')
    assert.equal((await (await request('', 'GET', undefined, restarted)).json()).recording.state, 'recording')
    const rearFinished = await stopAndWait(rearRecording, restarted)
    const latestServer = await listen(createM20VideoRecording(env, { spawnProcess }))
    assert.deepEqual((await (await request('', 'GET', undefined, latestServer)).json()).recording.streamIds, ['rear'])
    assert.deepEqual(await archiveContents(latestServer, rearFinished), ['rear.mp4'])
    assert.deepEqual(await archiveContents(latestServer, finished), ['lowlight.mp4', 'front.mp4'])
  } finally {
    for (const { child } of spawned) child.stdin.end()
    await rm(root, { recursive: true, force: true })
  }
})
