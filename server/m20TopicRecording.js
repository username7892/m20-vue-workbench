import express from 'express'
import { fork, execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { m20NosSshArgs } from './m20NosSsh.js'
import { writeBagMetadata } from './m20TopicBag.js'

const zip = promisify(execFile)
const workerPath = fileURLToPath(new URL('./m20TopicBagWorker.js', import.meta.url))
const defaultDirectory = fileURLToPath(new URL('../.m20-topic-recordings/', import.meta.url))
const profilePath = new URL('./m20RosProfile.sh', import.meta.url)
const catalogPath = new URL('./listM20RecordingTopics.py', import.meta.url)
const idPattern = /^[a-z0-9]+-[a-f0-9-]{36}$/
const terminalTaskStates = new Set(['SUCCEEDED', 'FAILED', 'CANCELED', 'CANCELLED'])
const historyPageSize = 20
const invalidName = /[<>:"/\\|?*\u0000-\u001f\u007f]/u
const recordingTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})
const topicOptions = [
  { id: 'cloud', label: '降采样点云', name: '/workbench/aligned_points_voxel', source: '/ALIGNED_POINTS', type: 'sensor_msgs/msg/PointCloud2', voxelize: true, default: true },
  { id: 'odom', label: '里程计', name: '/ODOM', type: 'nav_msgs/msg/Odometry', default: true },
  { id: 'left', label: '左目相机', name: '/camera/left/rect/image', type: 'sensor_msgs/msg/Image', default: true },
  { id: 'right', label: '右目相机', name: '/camera/right/rect/image', type: 'sensor_msgs/msg/Image' },
  { id: 'rtk', label: 'RTK 定位', name: '/FIBOCOM/net_rtk/gngga', type: 'fibocom_msgs/msg/FibocomRtkgngga', default: true },
  { id: 'rtk-xyz', label: 'RTK XYZ 定位', name: '/FIBOCOM/net_rtk/bestxyz', type: 'fibocom_msgs/msg/FibocomRtkbestxyz' },
].map(topic => ({ ...topic, source: topic.source ?? topic.name }))

function validRecordingName(name) {
  return typeof name === 'string' && name.length > 0 && !name.startsWith('.') && name.isWellFormed()
    && !invalidName.test(name) && Buffer.byteLength(name) <= 240
}

function namePart(value, fallback) {
  if (typeof value !== 'string') return fallback
  const cleaned = value.toWellFormed().replace(new RegExp(invalidName.source, 'gu'), '_').replace(/^[.\s]+|[.\s]+$/gu, '')
  let part = '', bytes = 0
  for (const character of cleaned) {
    bytes += Buffer.byteLength(character)
    if (bytes > 108) break
    part += character
  }
  return part || fallback
}

function defaultRecordingName(mapName, routeName, startedAt) {
  const { year, month, day, hour, minute, second } = Object.fromEntries(
    recordingTime.formatToParts(startedAt).map(part => [part.type, part.value]),
  )
  return `${namePart(mapName, '未识别地图')}_${namePart(routeName, '未命名路线')}_${year}${month}${day}-${hour}${minute}${second}`
}

export function createM20TopicRecording(env, backend, {
  createWorker = () => fork(workerPath, [], { execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }),
  taskPollMs = 3000,
} = {}) {
  const router = express.Router()
  const ssh = m20NosSshArgs(env)
  const root = resolve(env.M20_RECORDINGS_DIRECTORY || defaultDirectory)
  const archiveName = ({ id, name }) => validRecordingName(name) ? `${name}.tar.gz` : `patrol-${id}.tar.gz`
  const directory = id => join(root, id)
  const archive = job => join(directory(job.id), archiveName(job))
  const busy = job => ['starting', 'recording', 'stopping', 'packing'].includes(job?.state)
  let latest = null, worker = null, loading, starting = false, catalog = [], discovering

  const status = freeBytes => ({ available: Boolean(ssh && backend), topics: topicOptions, recording: latest, freeBytes })
  const fail = (res, code, message) => res.status(code).json({ error: message })

  async function diskFreeBytes() {
    const { bavail, bsize } = await statfs(root)
    return bavail * bsize
  }

  async function recordingIds() {
    const entries = await readdir(root, { withFileTypes: true })
    return entries.filter(entry => entry.isDirectory() && idPattern.test(entry.name)).map(entry => entry.name).sort().reverse()
  }

  async function discoverTopics() {
    const [profile, reader] = await Promise.all([readFile(profilePath, 'utf8'), readFile(catalogPath, 'utf8')])
    const child = spawn('ssh', [...ssh, 'bash -s'], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 12000 })
    const result = new Promise((resolve, reject) => {
      let output = ''
      child.stdout.setEncoding('utf8').on('data', data => {
        output += data
        if (output.length > 128 * 1024) child.kill()
      })
      child.once('error', reject)
      child.once('close', code => code === 0 ? resolve(output) : reject(new Error('106 ROS 话题读取失败')))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(`${profile}\nsource /home/user/fibocom_ws/install/setup.bash\n/usr/bin/python3 - <<'PY'\n${reader}\nPY\n`)
    return JSON.parse(await result).filter(([name, type]) => /^\/[A-Za-z0-9_/]+$/.test(name)
      && /^[A-Za-z0-9_]+\/msg\/[A-Za-z0-9_]+$/.test(type) && !topicOptions.some(topic => topic.name === name))
      .map(([name, type]) => ({ id: name, name, source: name, label: name, type }))
  }

  async function save(job) {
    const stateFile = join(directory(job.id), 'state.json')
    await writeFile(stateFile + '.tmp', JSON.stringify(job), { mode: 0o600 })
    await rename(stateFile + '.tmp', stateFile)
  }

  async function readJob(id) {
    const state = await readFile(join(directory(id), 'state.json'), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error
      return null
    })
    return state ? JSON.parse(state) : null
  }

  function stopRecording(job, stopReason) {
    const child = worker
    if (job !== latest || !child?.connected || !['starting', 'recording'].includes(job.state)) return
    job.state = 'stopping'
    if (stopReason) job.stopReason = stopReason
    child.send('stop', error => { if (error) child.kill() })
  }

  function monitorTask(job) {
    const controller = new AbortController()
    const url = new URL(`/api/tasks/${encodeURIComponent(job.taskId)}`, backend)
    const watching = () => !controller.signal.aborted && job === latest && ['starting', 'recording'].includes(job.state)
    let timer
    const schedule = () => { timer = setTimeout(check, taskPollMs).unref() }
    async function check() {
      if (!watching()) return
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])
        const response = await fetch(url, { signal })
        if (response.ok && response.status !== 204) {
          const task = await response.json()
          if (watching() && task?.id === job.taskId && terminalTaskStates.has(task.status)) stopRecording(job, 'task-ended')
        }
      } catch { /* Keep capturing when the patrol state is temporarily unavailable. */ }
      if (watching()) schedule()
    }
    schedule()
    return () => { clearTimeout(timer); controller.abort() }
  }

  async function finish(job, error = '') {
    job.state = 'packing'
    job.error = error
    const output = archive(job)
    const bag = join(directory(job.id), 'bag')
    try {
      const existing = await stat(output).catch(() => null)
      if (!existing?.size) {
        const { total, topics } = await writeBagMetadata(bag)
        job.counts = job.topics.map(topic => topics.find(row => row.name === topic.name)?.count ?? 0)
        if (!total) throw new Error(error || '没有收到所选话题的消息')
        await zip('tar', ['-I', 'gzip -1', '-cf', output + '.tmp', '-C', directory(job.id), 'bag'])
        await rename(output + '.tmp', output)
      }
      job.bytes = (await stat(output)).size
      job.state = 'ready'
      await save(job)
      await rm(bag, { recursive: true, force: true }).catch(() => {})
    } catch (reason) {
      job.state = 'error'
      job.error = `录制包未生成。${reason.message}`
      await rm(output + '.tmp', { force: true }).catch(() => {})
      await save(job).catch(() => {})
    }
  }

  function load() {
    if (loading) return loading
    loading = (async () => {
      await mkdir(root, { recursive: true, mode: 0o750 })
      const ids = await recordingIds()
      for (const id of ids) {
        latest = await readJob(id)
        if (!latest) continue
        if (busy(latest)) void finish(latest, '录制服务重启，已尝试打包此前写入的数据')
        break
      }
    })().catch(error => { loading = undefined; throw error })
    return loading
  }

  router.get('/', async (_req, res) => {
    if (ssh && backend) await load()
    const freeBytes = ssh && backend ? await diskFreeBytes().catch(() => null) : null
    res.set('Cache-Control', 'no-store').json(status(freeBytes))
  })

  router.get('/history', async (req, res) => {
    const { before } = req.query
    if (before !== undefined && (typeof before !== 'string' || !idPattern.test(before))) return fail(res, 400, '录制历史页参数无效')
    const ids = await recordingIds().catch(error => {
      if (error.code !== 'ENOENT') throw error
      return []
    })
    const recordings = []
    let nextBefore = null
    for (const id of ids) {
      if (before && id >= before) continue
      try {
        const saved = await readJob(id)
        const job = { id, name: saved?.name }
        const file = await stat(archive(job))
        if (!file.isFile() || file.size === 0) continue
        if (recordings.length === historyPageSize) {
          nextBefore = recordings.at(-1).id
          break
        }
        recordings.push({ id, filename: archiveName(job), bytes: file.size, startedAt: saved?.startedAt ?? null })
      } catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
      }
    }
    res.set('Cache-Control', 'no-store').json({ recordings, nextBefore })
  })

  router.get('/topics', async (_req, res) => {
    if (!ssh || !backend) return fail(res, 503, '录制服务未配置')
    discovering ??= discoverTopics().finally(() => { discovering = undefined })
    try {
      catalog = await discovering
      res.set('Cache-Control', 'no-store').json(catalog)
    } catch { fail(res, 502, '无法读取 106 正在发布的话题') }
  })

  router.post('/start', express.json({ limit: '8kb' }), async (req, res) => {
    if (!ssh || !backend) return fail(res, 503, '录制服务未配置')
    const { taskId, topics: ids, name: inputName, startedAt: clientTime, autoStop = false } = req.body ?? {}
    const availableTopics = [...topicOptions, ...catalog]
    if (typeof taskId !== 'string' || !taskId || !Array.isArray(ids) || !ids.length || ids.length > 32
      || ids.some(id => !availableTopics.some(topic => topic.id === id))) return fail(res, 400, '请选择巡检任务和要录制的话题（最多 32 项）')
    if (typeof autoStop !== 'boolean') return fail(res, 400, '巡检结束自动打包参数无效')
    const customName = typeof inputName === 'string' ? inputName.trim() : ''
    if ((inputName !== undefined && typeof inputName !== 'string') || (customName && !validRecordingName(customName))) {
      return fail(res, 400, '录制名称不能以点开头、含文件名禁用字符或超过 240 字节')
    }
    await load()
    if (starting || busy(latest)) return fail(res, 409, '已有录制正在进行')
    starting = true
    try {
      const response = await fetch(new URL('/api/tasks/active', backend), { signal: AbortSignal.timeout(5000) })
      if (!response.ok) return fail(res, 502, '无法核对 GOS 的巡检任务状态')
      const task = response.status === 204 ? null : await response.json()
      if (!task || task.id !== taskId || task.status !== 'RUNNING') return fail(res, 409, '请在巡检开始运行后再录制')
      if (await diskFreeBytes() <= 128 * 1024 * 1024) return fail(res, 507, 'GOS 剩余空间不足，无法开始录制')
      const topics = availableTopics.filter(topic => ids.includes(topic.id))
      const id = `${Date.now().toString(36)}-${randomUUID()}`
      const startedAt = Number.isSafeInteger(clientTime) && clientTime >= Date.UTC(2000, 0, 1) && clientTime < Date.UTC(2100, 0, 1) ? clientTime : Date.now()
      let name = customName
      if (!name) {
        const active = await fetch(new URL('/api/map/available', backend), { signal: AbortSignal.timeout(2500) })
          .then(async res => res.ok ? (await res.json()).filter(map => map.active) : [])
          .catch(() => [])
        name = defaultRecordingName(active.length === 1 ? active[0].id : null, task.route?.name, startedAt)
      }
      const job = { id, taskId, name, topics, counts: topics.map(() => 0), bytes: 0, state: 'starting', startedAt, autoStop, error: '' }
      const bag = join(directory(id), 'bag')
      await mkdir(bag, { recursive: true, mode: 0o750 })
      await save(job)
      latest = job
      const child = createWorker()
      worker = child
      const stopMonitor = autoStop ? monitorTask(job) : null
      let result
      child.on('message', update => {
        if (update.kind === 'progress') {
          if (update.ready && job.state === 'starting') job.state = 'recording'
          job.bytes = update.bytes
          job.counts = update.counts
        } else if (update.kind === 'finished') result = update
      })
      child.on('error', () => { result = { error: 'GOS 无法启动录制进程' } })
      child.once('close', () => {
        stopMonitor?.()
        worker = null
        void finish(job, result ? result.error : '录制进程中断')
      })
      child.send({ ssh, topics, directory: bag }, error => { if (error) child.kill() })
      res.status(202).json(job)
    } catch {
      if (!worker && latest?.state === 'starting') void finish(latest, 'GOS 无法启动录制进程')
      fail(res, 502, '无法开始录制，请核对 GOS 状态和录制目录')
    } finally { starting = false }
  })

  router.post('/:id/stop', async (req, res) => {
    await load()
    const job = latest
    if (!job || job.id !== req.params.id) return fail(res, 404, '没有找到本次录制')
    stopRecording(job)
    res.status(202).json(job)
  })

  router.get('/:id/download', async (req, res, next) => {
    const { id } = req.params
    if (!idPattern.test(id)) return fail(res, 404, '没有找到录制包')
    const job = { id, name: (await readJob(id))?.name }
    res.set('Cache-Control', 'no-store').download(archive(job), archiveName(job), { dotfiles: 'allow' }, err => {
      if (err && !res.headersSent) {
        if (err.code === 'ENOENT') fail(res, 404, '录制包尚未生成')
        else next(err)
      }
    })
  })

  router.use((error, _req, res, _next) => {
    if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') return fail(res, 400, '录制参数无效')
    fail(res, 500, '无法访问 GOS 的录制目录')
  })
  return router
}
