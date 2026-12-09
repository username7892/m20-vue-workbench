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
const topicOptions = [
  { id: 'cloud', label: '降采样点云', name: '/workbench/aligned_points_voxel', source: '/ALIGNED_POINTS', type: 'sensor_msgs/msg/PointCloud2', voxelize: true, default: true },
  { id: 'odom', label: '里程计', name: '/ODOM', type: 'nav_msgs/msg/Odometry', default: true },
  { id: 'left', label: '左目相机', name: '/camera/left/rect/image', type: 'sensor_msgs/msg/Image', default: true },
  { id: 'right', label: '右目相机', name: '/camera/right/rect/image', type: 'sensor_msgs/msg/Image' },
  { id: 'rtk', label: 'RTK 定位', name: '/FIBOCOM/net_rtk/gngga', type: 'fibocom_msgs/msg/FibocomRtkgngga', default: true },
  { id: 'rtk-xyz', label: 'RTK XYZ 定位', name: '/FIBOCOM/net_rtk/bestxyz', type: 'fibocom_msgs/msg/FibocomRtkbestxyz' },
].map(topic => ({ ...topic, source: topic.source ?? topic.name }))

export function createM20TopicRecording(env, backend) {
  const router = express.Router()
  const ssh = m20NosSshArgs(env)
  const root = resolve(env.M20_RECORDINGS_DIRECTORY || defaultDirectory)
  const archiveName = id => `patrol-${id}.tar.gz`
  const directory = id => join(root, id)
  const archive = id => join(directory(id), archiveName(id))
  const busy = job => ['starting', 'recording', 'stopping', 'packing'].includes(job?.state)
  let latest = null, worker = null, loading, starting = false, catalog = [], discovering

  const status = () => ({ available: Boolean(ssh && backend), topics: topicOptions, recording: latest })
  const fail = (res, code, message) => res.status(code).json({ error: message })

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

  async function finish(job, error = '') {
    job.state = 'packing'
    job.error = error
    const output = archive(job.id)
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
      const ids = (await readdir(root)).filter(id => idPattern.test(id)).sort().reverse()
      for (const id of ids) {
        const state = await readFile(join(directory(id), 'state.json'), 'utf8').catch(() => null)
        if (!state) continue
        latest = JSON.parse(state)
        if (busy(latest)) void finish(latest, '录制服务重启，已尝试打包此前写入的数据')
        break
      }
    })().catch(error => { loading = undefined; throw error })
    return loading
  }

  router.get('/', async (_req, res) => {
    if (ssh && backend) await load()
    res.set('Cache-Control', 'no-store').json(status())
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
    const { taskId, topics: ids } = req.body ?? {}
    const availableTopics = [...topicOptions, ...catalog]
    if (typeof taskId !== 'string' || !taskId || !Array.isArray(ids) || !ids.length || ids.length > 32
      || ids.some(id => !availableTopics.some(topic => topic.id === id))) return fail(res, 400, '请选择巡检任务和要录制的话题（最多 32 项）')
    await load()
    if (starting || busy(latest)) return fail(res, 409, '已有录制正在进行')
    starting = true
    try {
      const response = await fetch(new URL('/api/tasks/active', backend), { signal: AbortSignal.timeout(5000) })
      if (!response.ok) return fail(res, 502, '无法核对 GOS 的巡检任务状态')
      const task = response.status === 204 ? null : await response.json()
      if (!task || task.id !== taskId || task.status !== 'RUNNING') return fail(res, 409, '请在巡检开始运行后再录制')
      const { bavail, bsize } = await statfs(root)
      if (bavail * bsize <= 128 * 1024 * 1024) return fail(res, 507, 'GOS 剩余空间不足，无法开始录制')
      const topics = availableTopics.filter(topic => ids.includes(topic.id))
      const id = `${Date.now().toString(36)}-${randomUUID()}`
      const job = { id, taskId, topics, counts: topics.map(() => 0), bytes: 0, state: 'starting', startedAt: Date.now(), error: '' }
      const bag = join(directory(id), 'bag')
      await mkdir(bag, { recursive: true, mode: 0o750 })
      await save(job)
      latest = job
      const child = fork(workerPath, [], { execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
      worker = child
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
    if (worker?.connected && ['starting', 'recording'].includes(job.state)) {
      job.state = 'stopping'
      worker.send('stop', error => { if (error) worker?.kill() })
    }
    res.status(202).json(job)
  })

  router.get('/:id/download', (req, res, next) => {
    const { id } = req.params
    if (!idPattern.test(id)) return fail(res, 404, '没有找到录制包')
    res.set('Cache-Control', 'no-store').download(archive(id), archiveName(id), { dotfiles: 'allow' }, err => {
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
