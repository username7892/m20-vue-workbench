import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import test from 'node:test'
import express from 'express'
import { createM20VideoRecording } from './m20VideoRecording.js'

test('video recording waits for both cameras and saves a downloadable two-file archive', { timeout: 6000 }, async t => {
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
    const request = async (path = '', method = 'GET', body) => fetch(base + prefix + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
    const start = await request('/start', 'POST')
    assert.equal(start.status, 202)
    const { recording } = await start.json()
    assert.equal(recording.state, 'starting')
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

    assert.equal((await request('/stop', 'POST', { id: recording.id })).status, 202)
    let finished
    for (;;) {
      finished = (await (await request()).json()).recording
      if (finished.state !== 'finalizing') break
      await delay(20)
    }
    assert.equal(finished.state, 'ready', finished.error)
    assert.deepEqual((await readdir(join(root, recording.id))).sort(), ['state.json', 'video.tar.gz'])

    const restarted = await listen(createM20VideoRecording(env, { spawnProcess }))
    assert.equal((await (await fetch(restarted + prefix)).json()).recording.id, recording.id)
    const download = await fetch(restarted + finished.downloadUrl)
    assert.equal(download.status, 200)
    assert.match(download.headers.get('content-disposition'), /attachment.*\.tar\.gz/)
    const file = join(root, 'browser-download.tar.gz')
    await writeFile(file, Buffer.from(await download.arrayBuffer()))
    const { stdout } = await promisify(execFile)('tar', ['-tzf', file])
    assert.deepEqual(stdout.trim().split('\n'), ['lowlight.mp4', 'front.mp4'])
  } finally {
    for (const { child } of spawned) child.stdin.end()
    await rm(root, { recursive: true, force: true })
  }
})
