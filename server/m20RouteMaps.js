import express from 'express'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readM20MapCatalog } from './m20MapAsset.js'

const defaultDirectory = fileURLToPath(new URL('../.m20-route-maps/', import.meta.url))
const routeName = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,191}$/
const mapName = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/

export function createM20RouteMaps(env, upstream) {
  const directory = env.M20_ROUTE_MAPS_DIRECTORY || defaultDirectory
  const router = express.Router()

  router.get('/', async (_req, res) => {
    const entries = await readdir(directory).catch(error => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    const latest = new Map()
    const values = await Promise.all(entries.filter(name => /^[a-f0-9]{64}-\d+\.json$/.test(name)).map(async name => {
      return JSON.parse(await readFile(join(directory, name), 'utf8'))
    }))
    for (const binding of values) {
      const existing = latest.get(binding.routeId)
      if (!existing || existing.routeVersion < binding.routeVersion) latest.set(binding.routeId, binding)
    }
    res.set('Cache-Control', 'no-store').json([...latest.values()])
  })

  router.put('/:id', express.json({ limit: '2kb' }), async (req, res) => {
    const routeId = req.params.id
    const { mapKey, routeVersion } = req.body ?? {}
    if (!routeName.test(routeId) || typeof mapKey !== 'string' || !mapName.test(mapKey) || mapKey === 'active'
      || !Number.isSafeInteger(routeVersion) || routeVersion < 1) return res.status(400).json({error: '路线或地图参数无效'})
    if (!upstream) return res.status(503).json({error: 'M20 后端未配置'})
    const loadRoutes = async () => {
      const response = await fetch(new URL('/api/routes', upstream), {signal: AbortSignal.timeout(6000)})
      if (!response.ok) throw new Error('GOS request failed')
      return response.json()
    }
    let routes, catalog
    try {
      [routes, catalog] = await Promise.all([loadRoutes(), readM20MapCatalog(env, AbortSignal.timeout(8000))])
      if (!Array.isArray(routes) || !Array.isArray(catalog?.maps)) throw new Error('Invalid response')
    } catch {
      return res.status(502).json({error: '无法核对 GOS 路线或 106 地图目录'})
    }
    const route = routes.find(item => item.id === routeId)
    if (!route || route.version !== routeVersion) return res.status(409).json({error: '路线已更新，请重新读取后绑定地图'})
    if (!catalog.maps.includes(mapKey)) return res.status(400).json({error: '106 地图目录不存在该地图'})
    const binding = { routeId, mapKey, routeVersion }
    const prefix = createHash('sha256').update(routeId).digest('hex')
    const filename = join(directory, `${prefix}-${routeVersion}.json`)
    const temporary = join(directory, `${randomUUID()}.tmp`)
    await mkdir(directory, {recursive: true, mode: 0o700})
    try {
      await writeFile(temporary, JSON.stringify(binding), {flag: 'wx', mode: 0o600})
      await rename(temporary, filename)
    } finally {
      await rm(temporary, {force: true})
    }
    res.status(200).json(binding)
  })
  router.use((error, _req, res, _next) => {
    if (error.type === 'entity.parse.failed') return res.status(400).json({error: '路线或地图参数无效'})
    if (error.type === 'entity.too.large') return res.status(413).json({error: '路线地图参数过长'})
    res.status(500).json({error: '无法读取或保存路线所属地图'})
  })
  return router
}
