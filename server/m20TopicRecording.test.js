import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import express from 'express'
import { createM20TopicRecording } from './m20TopicRecording.js'
import { createTopicBag } from './m20TopicBag.js'

test('recording downloads work from the default hidden directory layout', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'm20-recordings-test-'))
  const root = join(temporary, '.m20-topic-recordings')
  const id = 'test-00000000-0000-4000-8000-000000000000'
  const file = `patrol-${id}.tar.gz`
  const app = express()
  app.use(createM20TopicRecording({ M20_RECORDINGS_DIRECTORY: root }, null))
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    await mkdir(join(root, id), { recursive: true })
    await writeFile(join(root, id, file), 'recording archive')
    const response = await fetch(`http://127.0.0.1:${server.address().port}/${id}/download`)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-disposition'), `attachment; filename="${file}"`)
    assert.equal(await response.text(), 'recording archive')

    const name = '东海地图_三楼巡检_20261209-153000'
    await writeFile(join(root, id, 'state.json'), JSON.stringify({ id, name }))
    await writeFile(join(root, id, name + '.tar.gz'), 'named recording archive')
    const named = await fetch(`http://127.0.0.1:${server.address().port}/${id}/download`)
    assert.equal(named.status, 200)
    assert.ok(named.headers.get('content-disposition').includes(`filename*=UTF-8''${encodeURIComponent(name + '.tar.gz')}`))
    assert.equal(await named.text(), 'named recording archive')
  } finally {
    server.close()
    await rm(temporary, { recursive: true, force: true })
  }
})

test('history lists named and legacy archives across pages and skips unfinished directories', async () => {
  const root = await mkdtemp(join(tmpdir(), 'm20-recording-history-'))
  const server = express().use(createM20TopicRecording({ M20_RECORDINGS_DIRECTORY: root }, null)).listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const url = `http://127.0.0.1:${server.address().port}/history`
    const id = n => `job-${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
    for (let i = 0; i < 22; i++) {
      const dir = join(root, id(i))
      await mkdir(dir)
      if (i === 21) {
        await writeFile(join(dir, 'state.json'), JSON.stringify({ id: id(i), state: 'recording' }))
        continue
      }
      const name = i === 20 ? '录制历史' : null
      if (name) await writeFile(join(dir, 'state.json'), JSON.stringify({ id: id(i), state: 'ready', name, startedAt: 100 }))
      await writeFile(join(dir, name ? `${name}.tar.gz` : `patrol-${id(i)}.tar.gz`), 'archive')
    }
    const first = await (await fetch(url)).json()
    assert.equal(first.recordings.length, 20)
    assert.deepEqual(first.recordings[0], { id: id(20), filename: '录制历史.tar.gz', bytes: 7, startedAt: 100 })
    assert.equal(first.nextBefore, id(1))
    const second = await (await fetch(`${url}?before=${first.nextBefore}`)).json()
    assert.deepEqual(second, { recordings: [{ id: id(0), filename: `patrol-${id(0)}.tar.gz`, bytes: 7, startedAt: null }], nextBefore: null })
    assert.equal((await fetch(`${url}?before=invalid`)).status, 400)
  } finally {
    server.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('auto-stop packages only when its own patrol reaches a confirmed terminal state', async () => {
  const root = await mkdtemp(join(tmpdir(), 'm20-recording-auto-stop-'))
  let task = { id: 'task-one', status: 'RUNNING' }, failed = false, reads = 0, stops = 0
  const tasks = express()
  tasks.get('/api/tasks/active', (_req, res) => res.json({ id: 'task-one', status: 'RUNNING' }))
  tasks.get('/api/tasks/task-one', (_req, res) => {
    reads++
    if (failed) return res.sendStatus(503)
    res.json(task)
  })
  const upstream = tasks.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const backend = `http://127.0.0.1:${upstream.address().port}`
  const server = express().use(createM20TopicRecording({ M20_RECORDINGS_DIRECTORY: root, M20_ODOM_SSH_HOST: 'user@localhost' }, backend, {
    taskPollMs: 20,
    createWorker() {
      const child = new EventEmitter()
      child.connected = true
      child.send = (message, callback) => {
        if (message === 'stop') {
          stops++
          setImmediate(() => {
            child.connected = false
            child.emit('message', { kind: 'finished', error: '' })
            child.emit('close')
          })
        } else {
          const bag = createTopicBag(message.directory, message.topics)
          bag.write(1, 100n, Buffer.from('payload'))
          bag.close()
          child.emit('message', { kind: 'progress', ready: true, bytes: 7, counts: [1] })
        }
        callback()
      }
      return child
    },
  })).listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const url = `http://127.0.0.1:${server.address().port}`
    const status = async () => (await fetch(url).then(res => res.json())).recording
    const launch = autoStop => fetch(`${url}/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: 'task-one', topics: ['odom'], name: '测试样本', autoStop }) })
    async function until(condition) {
      for (let attempt = 0; attempt < 250; attempt++) {
        if (await condition()) return
        await delay(10)
      }
      assert.fail('recording condition timed out')
    }

    const initial = await fetch(url).then(res => res.json())
    assert.ok(initial.freeBytes > 0)
    assert.equal((await launch('true')).status, 400)
    assert.equal((await launch(true)).status, 202)
    await until(() => reads > 0)
    for (const observation of [
      { id: 'task-one', status: 'PAUSED' },
      { id: 'task-two', status: 'SUCCEEDED' },
    ]) {
      task = observation
      const before = reads
      await until(() => reads >= before + 2)
      assert.equal((await status()).state, 'recording')
      assert.equal(stops, 0)
    }
    failed = true
    task = { id: 'task-one', status: 'SUCCEEDED' }
    const before = reads
    await until(() => reads >= before + 2)
    assert.equal((await status()).state, 'recording')
    failed = false
    await until(async () => (await status()).state === 'ready')
    assert.equal(stops, 1)
    assert.equal((await status()).stopReason, 'task-ended')

    const manual = await launch(false).then(res => res.json())
    const after = reads
    await delay(65)
    assert.equal((await status()).state, 'recording')
    assert.equal(reads, after)
    assert.equal(stops, 1)
    assert.equal((await fetch(`${url}/${manual.id}/stop`, { method: 'POST' })).status, 202)
    await until(async () => (await status()).state === 'ready')
    assert.equal(stops, 2)
    assert.equal((await status()).stopReason, undefined)
  } finally {
    server.close()
    upstream.close()
    await rm(root, { recursive: true, force: true })
  }
})
