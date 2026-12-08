import { HttpError } from './api'
import { voxelCentroids } from './pointCloudFilters.js'

export async function readMapPointCloud(id: string, signal: AbortSignal, activeOnly = false) {
  const query = activeOnly ? '?active=1' : ''
  const response = await fetch(`/api/workbench/maps/${encodeURIComponent(id)}/cloud${query}`, { signal, cache: 'no-store' })
  if (!response.ok) {
    const issue = await response.json().catch(() => null)
    throw new HttpError(response.status, issue?.error || '无法读取地图点云')
  }
  const data = await response.arrayBuffer()
  const { PCDLoader } = await import('three/addons/loaders/PCDLoader.js')
  signal.throwIfAborted()
  const model = new PCDLoader().parse(data)
  try {
    const points = voxelCentroids(model.geometry.getAttribute('position').array)
    if (!points.length) throw new Error('地图点云坐标无效')
    const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
    for (let i = 0; i < points.length; i += 3) {
      bounds.minX = Math.min(bounds.minX, points[i])
      bounds.minY = Math.min(bounds.minY, points[i + 1])
      bounds.maxX = Math.max(bounds.maxX, points[i])
      bounds.maxY = Math.max(bounds.maxY, points[i + 1])
    }
    return { points, bounds }
  } finally {
    model.geometry.dispose()
    model.material.dispose()
  }
}

export async function readMapGrid(id: string, signal: AbortSignal, activeOnly = false) {
  const query = activeOnly ? '?active=1' : ''
  const response = await fetch(`/api/workbench/maps/${encodeURIComponent(id)}/grid${query}`, { signal, cache: 'no-store' })
  if (!response.ok) {
    const issue = await response.json().catch(() => null)
    throw new HttpError(response.status, issue?.error || '无法读取地图栅格')
  }
  const { pixels, ...metadata } = await response.json()
  const { widthCells, heightCells, resolution } = metadata
  const raster = Uint8Array.from(atob(pixels), byte => byte.charCodeAt(0))
  if (!Number.isSafeInteger(widthCells) || !Number.isSafeInteger(heightCells) || widthCells <= 0 || heightCells <= 0
      || !Number.isFinite(resolution) || resolution <= 0 || raster.length !== widthCells * heightCells) {
    throw new Error('活动地图栅格尺寸无效')
  }
  return { raster, map: { ...metadata, id, archived: true, width: widthCells * resolution, height: heightCells * resolution } }
}
