import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const capture = promisify(execFile)
const cameras = new Set(['front', 'rear'])
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

export function createM20CameraSnapshot(backend) {
  const pending = new Map()
  return async (req, res) => {
    const camera = req.params.camera
    if (!cameras.has(camera)) return res.status(404).json({error: '相机不存在'})
    if (!backend) return res.status(503).json({error: 'M20 视频主机未配置'})
    if (req.method === 'HEAD') return res.type('image/png').end()
    let snapshot = pending.get(camera)
    if (!snapshot) {
      const input = `rtsp://${backend.hostname}:8555/camera-${camera}`
      snapshot = capture('ffmpeg', ['-nostdin', '-loglevel', 'error', '-rtsp_transport', 'tcp', '-i', input,
        '-map', '0:v:0', '-frames:v', '1', '-c:v', 'png', '-threads:v', '1', '-f', 'image2pipe', 'pipe:1'], {
        encoding: 'buffer', timeout: 8000, maxBuffer: 6 * 1024 * 1024, killSignal: 'SIGKILL',
      }).finally(() => pending.delete(camera))
      pending.set(camera, snapshot)
    }
    try {
      const { stdout } = await snapshot
      if (!stdout.subarray(0, pngSignature.length).equals(pngSignature)) throw new Error('Invalid PNG frame')
      res.set('Cache-Control', 'no-store').type('image/png').send(stdout)
    } catch {
      res.status(502).json({error: '相机未返回可用画面'})
    }
  }
}
