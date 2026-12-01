import { rasterToOccupancyGrid, xyzFloatCloud } from './workbenchNavigation.js'

const assetBase = `${import.meta.env.BASE_URL}pose-demo`
const mapIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

async function fetchAsset(path, signal) {
  const response = await fetch(`${assetBase}/${path}`, { signal })
  if (!response.ok) throw new Error(`地图资源加载失败（HTTP ${response.status}）。`)
  return response
}

export async function loadArchivedMaps(signal) {
  const entries = await (await fetchAsset('catalog.json', signal)).json()
  if (!Array.isArray(entries) || !entries.length || entries.some(entry =>
    typeof entry?.id !== 'string' || !mapIdPattern.test(entry.id) || typeof entry.label !== 'string')) {
    throw new Error('没有可用的归档地图。')
  }
  return entries
}

export async function loadArchivedGrid(entry, signal) {
  const response = await fetchAsset(`${entry.id}/grid.png`, signal)
  const image = await createImageBitmap(await response.blob())
  try {
    const metadata = entry.metadata
    if (!metadata || image.width !== metadata.width || image.height !== metadata.height ||
      ![metadata.resolution, metadata.originX, metadata.originY, metadata.originYaw].every(Number.isFinite) || metadata.resolution <= 0) {
      throw new Error('归档栅格图与地图元数据不匹配。')
    }
    return rasterToOccupancyGrid({ metadata, image })
  } finally {
    image.close()
  }
}

export async function loadArchivedCloud(entry, signal) {
  const response = await fetchAsset(`${entry.id}/cloud.bin`, signal)
  if (!response.body || typeof DecompressionStream === 'undefined') throw new Error('当前浏览器无法解压归档点云。')
  const buffer = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  const cloud = xyzFloatCloud(buffer, 0.1)
  if (!cloud) throw new Error('归档点云为空或格式无效。')
  return cloud
}
