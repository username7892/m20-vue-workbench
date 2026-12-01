const protocolMapId = 0
const routeTerminal = new Set(['SUCCEEDED', 'FAILED', 'CANCELED'])

export function isActiveM20Task(task) {
  return Boolean(task && !routeTerminal.has(task.status))
}

export function hasRouteCoordinates(mission) {
  return Boolean(mission?.waypoints?.length && mission.waypoints.every(({ pose }) =>
    [pose?.x, pose?.y, pose?.yaw].every(Number.isFinite) && Math.abs(pose.yaw) <= Math.PI))
}

export function makeM20Route(mission, id, version) {
  if (!hasRouteCoordinates(mission)) throw new Error('路线包含无效坐标或朝向。')
  const passes = Number(mission.loopCount || 1)
  if (!Number.isInteger(passes) || passes < 1 || passes > 99) throw new Error('巡检轮数应为 1 至 99。')
  const points = []
  for (let lap = 0; lap < passes; lap++) {
    for (const point of mission.waypoints) {
      const waitMs = Math.round(Number(point.dwellSeconds ?? mission.dwellSeconds ?? 0) * 1000)
      if (!Number.isFinite(waitMs) || waitMs < 0 || waitMs > 300000) {
        throw new Error(`巡检点「${point.name}」停留时间超出 M20 支持的 300 秒。`)
      }
      points.push({
        sequence: points.length,
        x: point.pose.x,
        y: point.pose.y,
        z: 0,
        yaw: point.pose.yaw,
        mapId: protocolMapId,
        pointInfo: 1,
        gait: 0x3002,
        speed: 1,
        manner: 0,
        obstacleMode: 0,
        navigationMode: 1,
        mode: 'FLAT',
        pointTask: { action: 'NONE', waitMs }
      })
    }
  }
  return { id, name: mission.name, version, points, recognitionMode: 'OFF' }
}

export function pointWithinMap(map, x, y) {
  const dx = x - map.originX
  const dy = y - map.originY
  const cos = Math.cos(map.originYaw)
  const sin = Math.sin(map.originYaw)
  const column = (dx * cos + dy * sin) / map.resolution
  const row = (-dx * sin + dy * cos) / map.resolution
  return column >= 0 && column < map.width && row >= 0 && row < map.height
}

export function rasterToOccupancyGrid({ metadata, image }) {
  const { width, height, originX, originY, originYaw, resolution } = metadata
  const { freeThreshold, occupiedThreshold } = metadata
  const hasThresholds = Number.isFinite(freeThreshold) && Number.isFinite(occupiedThreshold) && freeThreshold < occupiedThreshold
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  context.drawImage(image, 0, 0)
  const pixels = context.getImageData(0, 0, width, height).data
  const data = new Int8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = ((height - 1 - y) * width + x) * 4
      const gray = pixels[offset]
      const occupied = (255 - gray) / 255
      let cell = -1
      if (pixels[offset + 3] !== 0) {
        if (hasThresholds) cell = occupied > occupiedThreshold ? 100 : occupied < freeThreshold ? 0 : -1
        else if (gray !== 128 && gray !== 205) cell = gray > 235 ? 0 : gray < 65 ? 100 : Math.round(occupied * 100)
      }
      data[y * width + x] = cell
    }
  }
  return {
    header: { frame_id: 'map' },
    info: {
      width, height, resolution,
      origin: { position: { x: originX, y: originY, z: 0 }, orientation: { x: 0, y: 0, z: Math.sin(originYaw / 2), w: Math.cos(originYaw / 2) } }
    },
    data
  }
}

export function xyzFloatCloud(buffer, voxelSize = 0) {
  if (!buffer.byteLength || buffer.byteLength % 12 !== 0) return null
  const view = new DataView(buffer)
  const positions = new Float32Array(buffer.byteLength / 4)
  const voxels = voxelSize > 0 ? new Set() : null
  const scale = 1 / voxelSize
  let count = 0
  for (let offset = 0; offset < buffer.byteLength; offset += 12) {
    const x = view.getFloat32(offset, true)
    const y = view.getFloat32(offset + 4, true)
    const z = view.getFloat32(offset + 8, true)
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue
    if (voxels) {
      const key = `${Math.floor(x * scale)},${Math.floor(y * scale)},${Math.floor(z * scale)}`
      if (voxels.has(key)) continue
      voxels.add(key)
    }
    positions[count] = x
    positions[count + 1] = y
    positions[count + 2] = z
    count += 3
  }
  return count ? { header: { frame_id: 'map' }, positions: positions.subarray(0, count) } : null
}
