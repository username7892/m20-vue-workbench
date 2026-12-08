import { mapCloudVoxelSize } from '../../m20-console/pointCloudFilters.js'

export const mappingPointLimit = 20_000

export function createMappingPointHistory() {
  const samples = new Float32Array(mappingPointLimit * 3)
  const occupied = new Set<string>()
  let cellSize = mapCloudVoxelSize

  const cell = (x: number, y: number, z: number) =>
    `${Math.floor(x / cellSize)},${Math.floor(y / cellSize)},${Math.floor(z / cellSize)}`

  function addPoint(x: number, y: number, z: number, key: string) {
    const offset = occupied.size * 3
    occupied.add(key)
    samples[offset] = x
    samples[offset + 1] = y
    samples[offset + 2] = z
  }

  function coarsen() {
    const length = occupied.size * 3
    cellSize *= 2
    occupied.clear()
    for (let i = 0; i < length; i += 3) {
      const x = samples[i]!, y = samples[i + 1]!, z = samples[i + 2]!
      const key = cell(x, y, z)
      if (!occupied.has(key)) addPoint(x, y, z, key)
    }
  }

  return {
    clear() {
      occupied.clear()
      cellSize = mapCloudVoxelSize
    },
    append(points: Float32Array) {
      let changed = false
      for (let i = 0; i < points.length; i += 3) {
        const x = points[i]!, y = points[i + 1]!, z = points[i + 2]!
        let key = cell(x, y, z)
        if (occupied.has(key)) continue
        while (occupied.size >= mappingPointLimit) {
          // Retain the scan area at lower density when the preview reaches its budget.
          coarsen()
          changed = true
        }
        key = cell(x, y, z)
        if (occupied.has(key)) continue
        addPoint(x, y, z, key)
        changed = true
      }
      return changed ? samples.subarray(0, occupied.size * 3) : undefined
    },
  }
}
