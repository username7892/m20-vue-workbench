import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import express from 'express'
import { createM20TopicRecording } from './m20TopicRecording.js'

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
