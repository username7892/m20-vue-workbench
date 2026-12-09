import express from 'express'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'

const pack = promisify(execFile)
const endpoint = '/api/workbench/video-recordings'
const idPattern = /^[a-z0-9]+-[a-f0-9-]{36}$/
const cameras = [
  { id: 'lowlight', name: '微光相机', default: true, path: '/camera-lowlight', file: 'lowlight.mp4' },
  { id: 'front', name: '前摄', default: true, path: '/camera-front', file: 'front.mp4' },
  { id: 'rear', name: '后摄', default: false, path: '/camera-rear', file: 'rear.mp4' },
]
const streams = cameras.map(({ id, name, default: selected }) => ({ id, name, default: selected }))
const defaultStreamIds = streams.filter(stream => stream.default).map(stream => stream.id)
const cameraById = new Map(cameras.map(camera => [camera.id, camera]))
const reserveBytes = 128 * 1024 * 1024
const timeFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium',
})

function rtspOrigin(value) {
  if (!value) return null
  const url = new URL(value)
  if (url.protocol !== 'rtsp:' || !url.hostname || url.username || url.password ||
    !['', '/'].includes(url.pathname) || url.search || url.hash) {
    throw new Error('M20_VIDEO_RECORDING_RTSP_ORIGIN 必须是无路径的 RTSP 服务地址')
  }
  return url
}

const activeState = job => ['starting', 'recording', 'finalizing'].includes(job?.state)

function validStreamIds(ids) {
  return Array.isArray(ids) && ids.length > 0 && ids.length <= cameras.length &&
    new Set(ids).size === ids.length && ids.every(id => cameraById.has(id))
}

function captureCamera(origin, directory, camera, spawnProcess, progress, exited) {
  const child = spawnProcess('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1',
    '-rtsp_transport', 'tcp', '-timeout', '22000000', '-i', new URL(camera.path, origin).href,
    '-map', '0:v:0', '-c:v', 'copy', '-n', join(directory, camera.file),
  ], { stdio: ['pipe', 'pipe', 'ignore'] })

  const channel = { ...camera, child, frames: 0, lastFrame: 0, closed: false, succeeded: false, timers: [] }
  const lines = createInterface({ input: child.stdout })
  lines.on('line', line => {
    const frames = /^frame=\s*(\d+)$/.exec(line)?.[1]
    if (frames && Number(frames) > channel.frames) {
      channel.frames = Number(frames)
      channel.lastFrame = performance.now()
      progress()
    }
  })
  // A source can terminate between stop being requested and FFmpeg reading stdin.
  child.stdin.on('error', () => {})
  child.on('error', () => {})
  child.once('close', code => {
    channel.closed = true
    channel.succeeded = code === 0 && channel.frames > 0
    channel.timers.forEach(clearTimeout)
    exited(channel)
  })
  return channel
}

function stopCamera(channel) {
  if (channel.closed) return
  const { child } = channel
  child.stdin.end('q')
  channel.timers.push(
    setTimeout(() => child.kill('SIGTERM'), 5000).unref(),
    setTimeout(() => child.kill('SIGKILL'), 8000).unref(),
  )
}

export function createM20VideoRecording(env, {
  spawnProcess = spawn,
  startupTimeout = 30000,
  stallTimeout = 20000,
} = {}) {
  const router = express.Router()
  const origin = rtspOrigin(env.M20_VIDEO_RECORDING_RTSP_ORIGIN)
  const root = env.M20_VIDEO_RECORDINGS_DIRECTORY ? resolve(env.M20_VIDEO_RECORDINGS_DIRECTORY) : null
  const available = Boolean(origin && root)
  let latest = null, capture = null, loading, starting = false
  const directory = id => join(root, id)
  const stateFile = id => join(directory(id), 'state.json')
  const archive = id => join(directory(id), 'video.tar.gz')
  const temporaryArchive = id => archive(id) + '.tmp'
  const respond = (res, status = 200) => res.status(status).set('Cache-Control', 'no-store').json({ available, streams, recording: latest })
  const fail = (res, status, error) => res.status(status).json({ error })

  function stateWithArchive(job) {
    return {
      ...job,
      state: 'ready',
      downloadName: `M20-video-${timeFormat.format(job.startedAt).replace(/:/g, '').replace(' ', '_')}.tar.gz`,
      downloadUrl: `${endpoint}/${job.id}/download`,
    }
  }

  async function size(file) {
    return (await stat(file).catch(error => {
      if (error.code !== 'ENOENT') throw error
      return null
    }))?.size ?? 0
  }

  async function diskFreeBytes() {
    const { bavail, bsize } = await statfs(root)
    return bavail * bsize
  }

  async function cleanFiles({ id, streamIds }, preserveSources = false) {
    const files = preserveSources ? [] : streamIds.map(streamId => join(directory(id), cameraById.get(streamId).file))
    await Promise.all([...files, temporaryArchive(id)]
      .map(file => rm(file, { force: true }).catch(() => {})))
  }

  async function save(job) {
    const file = stateFile(job.id)
    await writeFile(file + '.tmp', JSON.stringify(job), { mode: 0o600 })
    await rename(file + '.tmp', file)
  }

  async function readJob(id) {
    try {
      const job = JSON.parse(await readFile(stateFile(id), 'utf8'))
      if (job?.id === id && Number.isSafeInteger(job.startedAt) && job.startedAt > 0 && job.startedAt <= 8.64e15) {
        const { streamIds = defaultStreamIds } = job
        if (validStreamIds(streamIds)) return { ...job, streamIds }
      }
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
    }
    return null
  }

  function load() {
    if (!available) return
    loading ??= (async () => {
      await mkdir(root, { recursive: true, mode: 0o750 })
      const entries = await readdir(root, { withFileTypes: true })
      for (const entry of entries.filter(entry => entry.isDirectory() && idPattern.test(entry.name))
        .sort((left, right) => right.name.localeCompare(left.name))) {
        const job = await readJob(entry.name)
        if (!job) continue
        if (await size(archive(job.id))) {
          latest = stateWithArchive(job)
          await cleanFiles(job)
        } else if (job.state === 'error') {
          latest = job
        } else {
          const preserveSources = job.state === 'finalizing'
          const error = preserveSources ? '视频打包中断，录制的 MP4 已保留在 GOS' : '录像中断，未生成完整的视频包'
          latest = { ...job, state: 'error', error }
          await cleanFiles(job, preserveSources)
        }
        break
      }
    })().catch(error => { loading = undefined; throw error })
    return loading
  }

  async function finish(session) {
    const { job, channels, filenames } = session
    let result, preserveSources = false
    try {
      const sizes = await Promise.all(filenames.map(file => size(join(directory(job.id), file))))
      if (!channels.every(channel => channel.succeeded) || sizes.some(bytes => bytes === 0)) {
        throw new Error(session.warning || '所选视频源中有画面未成功录制，未生成视频包')
      }
      preserveSources = true
      if (session.warning) job.warning = session.warning
      await save(job)
      if (await diskFreeBytes() < sizes.reduce((total, bytes) => total + bytes, 0) + 8 * 1024 * 1024) {
        throw new Error('GOS 剩余空间不足，无法打包视频')
      }
      await pack('tar', ['-I', 'gzip -1', '-cf', temporaryArchive(job.id), '-C', directory(job.id), ...filenames])
      await rename(temporaryArchive(job.id), archive(job.id))
      preserveSources = false
      result = stateWithArchive(job)
    } catch (error) {
      const message = error.code ? 'GOS 无法完成视频打包' : error.message
      result = { ...job, state: 'error', error: preserveSources ? `${message}，录制的 MP4 已保留在 GOS` : message }
    }
    await cleanFiles(job, preserveSources)
    await save(result).catch(() => {})
    latest = result
    capture = null
  }

  function capturing(session) {
    return capture === session && ['starting', 'recording'].includes(session.job.state)
  }

  function stop(session, warning) {
    if (!capturing(session)) return
    const { job } = session
    session.warning = warning
    job.state = 'finalizing'
    clearInterval(session.timer)
    for (const channel of session.channels) stopCamera(channel)
  }

  async function monitor(session) {
    if (!capturing(session)) return
    const { job, channels, filenames } = session
    const waiting = job.state === 'starting'
    const now = performance.now()
    if (waiting && now - session.requestedAt >= startupTimeout) {
      const missing = channels.filter(channel => !channel.frames).map(channel => channel.name).join('、')
      stop(session, `${missing}未收到画面，录像启动超时`)
      return
    }
    const stalled = channels.find(channel => channel.lastFrame && now - channel.lastFrame >= stallTimeout)
    if (stalled) {
      stop(session, `${stalled.name}长时间没有画面，已提前结束录像`)
      return
    }
    if (session.checkingDisk) return
    session.checkingDisk = true
    try {
      const sizes = await Promise.all(filenames.map(file => size(join(directory(job.id), file))))
      const used = sizes.reduce((total, bytes) => total + bytes, 0)
      if (await diskFreeBytes() <= used + reserveBytes) stop(session, 'GOS 剩余空间不足，已自动结束录像')
    } catch {
      stop(session, '无法检查 GOS 的录像空间')
    } finally { session.checkingDisk = false }
  }

  router.get('/', async (_req, res) => {
    await load()
    respond(res)
  })

  router.post('/start', express.json({ limit: '1kb' }), async (req, res) => {
    if (!available) return fail(res, 503, 'GOS 视频录制未配置')
    const { streamIds = defaultStreamIds } = req.body ?? {}
    if (Array.isArray(req.body) || !validStreamIds(streamIds)) return fail(res, 400, '请选择有效且不重复的录像视频源')
    const selected = streamIds.map(id => cameraById.get(id))
    await load()
    if (starting || capture || activeState(latest)) return fail(res, 409, '已有视频录制正在进行')
    starting = true
    try {
      if (await diskFreeBytes() <= 2 * reserveBytes) return fail(res, 507, 'GOS 剩余空间不足，无法开始录像')
      const startedAt = Date.now()
      const id = `${startedAt.toString(36)}-${randomUUID()}`
      const job = { id, state: 'starting', startedAt, streamIds }
      await mkdir(directory(id), { mode: 0o750 })
      await save(job)
      latest = job
      const session = { job, channels: [], filenames: selected.map(camera => camera.file), requestedAt: performance.now() }
      capture = session
      const progress = () => {
        if (job.state === 'starting' && session.channels.every(channel => channel.frames > 0)) job.state = 'recording'
      }
      const exited = channel => {
        stop(session, `${channel.name}视频源中断，已提前结束录像`)
        if (session.channels.every(channel => channel.closed)) void finish(session)
      }
      try {
        for (const camera of selected) {
          session.channels.push(captureCamera(origin, directory(id), camera, spawnProcess, progress, exited))
        }
        session.timer = setInterval(() => void monitor(session), 1000).unref()
      } catch {
        stop(session, 'GOS 无法启动录像进程')
        if (session.channels.length === 0) void finish(session)
      }
      respond(res, 202)
    } finally { starting = false }
  })

  router.post('/stop', express.json({ limit: '1kb' }), async (req, res) => {
    if (!available) return fail(res, 503, 'GOS 视频录制未配置')
    await load()
    const id = req.body?.id
    if (id !== undefined && (typeof id !== 'string' || !idPattern.test(id))) return fail(res, 400, '录像会话无效')
    if (!latest || (id && latest.id !== id)) return fail(res, 409, '录像会话已变化，请刷新录像状态')
    if (capture) stop(capture)
    respond(res, 202)
  })

  router.get('/:id/download', async (req, res, next) => {
    const { id } = req.params
    if (!available || !idPattern.test(id)) return fail(res, 404, '没有找到视频包')
    const job = await readJob(id)
    if (!job || !await size(archive(id))) return fail(res, 404, '视频包尚未生成')
    const { downloadName } = stateWithArchive(job)
    res.set('Cache-Control', 'no-store').download(archive(id), downloadName, { dotfiles: 'allow' }, error => {
      if (error && !res.headersSent) next(error)
    })
  })

  router.use((error, _req, res, _next) => {
    if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') return fail(res, 400, '录像参数无效')
    fail(res, 500, '无法访问 GOS 的视频录制目录')
  })
  return router
}
