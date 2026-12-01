import { constants } from 'node:fs'
import { open, readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'

const namespace = '/local-maps/'
const catalogName = 'catalog.json'
const assetPath = /^\/local-maps\/([a-zA-Z0-9_-]+)\/(grid\.u8|cloud\.xyzf32)$/
const mapId = /^[a-zA-Z0-9_-]+$/
const float32PointBytes = 3 * Float32Array.BYTES_PER_ELEMENT

function respondJson(response, status, value) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  response.end(JSON.stringify(value))
}

async function samePath(path) {
  return await realpath(path) === path
}

async function readCatalog(directory) {
  const path = join(directory, catalogName)
  let contents
  try {
    if (!await samePath(path)) throw new Error('Unexpected local catalog location')
    contents = await readFile(path, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }

  const items = JSON.parse(contents)
  if (!Array.isArray(items)) throw new Error('Invalid local catalog')
  const ids = new Set()
  return items.map((item) => {
    const {
      id, label, widthCells, heightCells, resolution, originX, originY, originYaw, cloudPoints, raster, cloud,
      negate = 0, occupiedThresh = .65, freeThresh = .196,
    } = item
    if (typeof id !== 'string' || !mapId.test(id) || ids.has(id) || typeof label !== 'string' || !label.trim()
      || ![widthCells, heightCells, cloudPoints].every(value => Number.isSafeInteger(value) && value > 0)
      || !Number.isSafeInteger(widthCells * heightCells) || !Number.isSafeInteger(cloudPoints * float32PointBytes)
      || ![resolution, originX, originY, originYaw].every(Number.isFinite) || resolution <= 0
      || ![0, 1].includes(negate) || ![occupiedThresh, freeThresh].every(value => Number.isFinite(value) && value >= 0 && value <= 1)
      || freeThresh > occupiedThresh
      || raster !== 'grid.u8' || cloud !== 'cloud.xyzf32') {
      throw new Error('Invalid local catalog entry')
    }
    ids.add(id)
    return {
      id, label, widthCells, heightCells, resolution, originX, originY, originYaw, cloudPoints, raster, cloud,
      negate, occupiedThresh, freeThresh,
    }
  })
}

async function sendAsset(response, directory, map, name) {
  const path = join(directory, map.id, name)
  let file
  try {
    if (await samePath(path)) file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  } catch (error) {
    if (!['ENOENT', 'ELOOP'].includes(error.code)) throw error
  }
  if (!file) {
    respondJson(response, 404, { error: '本地地图资源不存在' })
    return
  }

  try {
    const expectedBytes = name === map.raster ? map.widthCells * map.heightCells : map.cloudPoints * float32PointBytes
    const info = await file.stat()
    if (!info.isFile() || info.size !== expectedBytes) {
      respondJson(response, 422, { error: '本地地图资源尺寸与目录不一致' })
      return
    }
    response.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': expectedBytes,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    await pipeline(file.createReadStream({ autoClose: false }), response)
  } finally {
    await file.close()
  }
}

export function localMapsPlugin() {
  let root

  function install(server) {
    server.middlewares.use((request, response, next) => {
      const path = request.url?.split('?', 1)[0]
      if (path !== '/local-maps' && !path?.startsWith(namespace)) return next()
      if (request.method !== 'GET') {
        response.setHeader('Allow', 'GET')
        respondJson(response, 405, { error: '仅支持读取本地地图' })
        return
      }
      void serve(path, response).catch(() => {
        if (response.destroyed) return
        if (response.headersSent) response.destroy()
        else respondJson(response, 500, { error: '无法读取本地地图资源' })
      })
    })
  }

  async function serve(path, response) {
    const match = assetPath.exec(path)
    if (path !== namespace + catalogName && !match) {
      respondJson(response, 404, { error: '本地地图资源不存在' })
      return
    }
    const directory = join(await realpath(root), 'local-maps')
    const items = await readCatalog(directory)
    if (!match) {
      respondJson(response, 200, items)
      return
    }
    const [, id, name] = match
    const map = items.find(item => item.id === id)
    if (map) await sendAsset(response, directory, map, name)
    else respondJson(response, 404, { error: '本地地图资源不存在' })
  }

  return {
    name: 'm20-local-maps',
    configResolved(config) { root = config.root },
    configureServer: install,
    configurePreviewServer: install,
  }
}
