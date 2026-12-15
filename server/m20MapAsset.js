import { previewXYZ } from './m20MapPreview.js'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { m20NosSshArgs } from './m20NosSsh.js'

const mapId = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/
const limit = 32 * 1024 * 1024
const readAsset = readFileSync(new URL('./readM20MapAsset.py', import.meta.url))

class MapAssetError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

async function readMapAsset(env, { id, mode, asset, signal }) {
  const args = m20NosSshArgs(env)
  const catalog = asset === 'catalog'
  const label = catalog ? '目录' : asset === 'grid' ? '栅格' : '点云'
  if (!args) throw new MapAssetError(503, 'M20 地图主机未配置')
  if (!catalog && (!mapId.test(id) || id === 'active')) throw new MapAssetError(400, '地图名称无效')
  const reader = spawn('ssh', [...args, `/usr/bin/python3 - ${id} ${mode} ${asset}`], {stdio: ['pipe', 'pipe', 'ignore'], signal})
  const chunks = []
  let bytes = 0
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    reader.kill()
  }, 15000)
  try {
    const code = await new Promise((resolve, reject) => {
      reader.on('error', () => reject(new MapAssetError(502, '无法连接 M20 地图主机')))
      reader.once('close', resolve)
      reader.stdin.on('error', () => reader.kill())
      reader.stdin.end(readAsset)
      reader.stdout.on('data', chunk => {
        bytes += chunk.length
        if (bytes > limit) reader.kill()
        else chunks.push(chunk)
      })
    })
    if (bytes > limit) throw new MapAssetError(422, `地图${label}超过 32 MiB`)
    if (timedOut) throw new MapAssetError(504, `读取地图${label}超时`)
    if (code === 3) throw new MapAssetError(409, '机器人活动地图已变更')
    if (code === 4) throw new MapAssetError(404, `此地图暂无${label}`)
    if (code === 5) throw new MapAssetError(422, `无法解析此地图的${label}格式`)
    if (code !== 0 || !bytes) throw new MapAssetError(502, `无法读取地图${label}`)
    return Buffer.concat(chunks, bytes)
  } finally {
    clearTimeout(timeout)
  }
}

export async function readM20MapCatalog(env, signal) {
  const data = await readMapAsset(env, { id: '-', mode: 'preview', asset: 'catalog', signal })
  return JSON.parse(data.toString('utf8'))
}

export async function readBindingGrid(env, id, signal) {
  const data = await readMapAsset(env, { id, mode: 'preview', asset: 'grid', signal })
  return JSON.parse(data.toString('utf8'))
}

export function createM20MapAsset(env, asset) {
  return async (req, res) => {
    const controller = new AbortController()
    const abort = () => controller.abort()
    res.once('close', abort)
    try {
      const data = await readMapAsset(env, {
        id: asset === 'catalog' ? '-' : req.params.id,
        mode: req.query.active === '1' ? 'active' : 'preview',
        asset: asset === 'xyz' ? 'cloud' : asset,
        signal: controller.signal,
      })
      if (asset === 'xyz') {
        const xyz = previewXYZ(data)
        if (!xyz) return res.status(422).json({ error: '点云格式不支持 XYZ 预览' })
        return res.set({ 'X-M20-Cloud-Source': 'nos-pcd', 'Cache-Control': 'no-store' }).type('application/octet-stream').send(xyz)
      }
      const type = asset === 'cloud' ? 'application/octet-stream' : 'application/json'
      res.set('Cache-Control', 'no-store').type(type).send(data)
    } catch (error) {
      if (!res.destroyed) res.status(error.status ?? 502).json({error: error.message})
    } finally {
      res.off('close', abort)
    }
  }
}
