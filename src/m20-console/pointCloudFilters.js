export const mapCloudVoxelSize = 0.1

export function voxelCentroids(points, size = mapCloudVoxelSize) {
  const cells = new Map()
  for (let i = 0; i + 2 < points.length; i += 3) {
    const x = points[i], y = points[i + 1], z = points[i + 2]
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue
    const key = `${Math.floor(x / size)},${Math.floor(y / size)},${Math.floor(z / size)}`
    const cell = cells.get(key)
    if (cell) {
      cell[0] += x
      cell[1] += y
      cell[2] += z
      cell[3]++
    } else {
      cells.set(key, [x, y, z, 1])
    }
  }

  const result = new Float32Array(cells.size * 3)
  let offset = 0
  for (const [x, y, z, count] of cells.values()) {
    result[offset++] = x / count
    result[offset++] = y / count
    result[offset++] = z / count
  }
  return result
}

export function clipPointCloudHeight(points, maxZ = Infinity, minZ = -Infinity) {
  if (!points) return undefined
  if (minZ === -Infinity && maxZ === Infinity) return points
  let count = 0
  for (let i = 2; i < points.length; i += 3) {
    if (points[i] >= minZ && points[i] <= maxZ) count++
  }
  if (count * 3 === points.length) return points

  const visible = new Float32Array(count * 3)
  let offset = 0
  for (let i = 0; i < points.length; i += 3) {
    const z = points[i + 2]
    if (z >= minZ && z <= maxZ) {
      visible[offset++] = points[i]
      visible[offset++] = points[i + 1]
      visible[offset++] = z
    }
  }
  return visible
}
