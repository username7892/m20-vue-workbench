export function worldToMap(map, x, y) {
  const angle = map.originYaw ?? 0
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const dx = x - (map.originX ?? 0)
  const dy = y - (map.originY ?? 0)
  return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos }
}

export function mapContainsPoint(map, point) {
  if (!map || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return false
  const { x, y } = worldToMap(map, point.x, point.y)
  const tolerance = 1e-7
  return x >= -tolerance && y >= -tolerance && x <= map.width + tolerance && y <= map.height + tolerance
}

// Identical bounds and configuration rules for the browser and binding service.
export function gridBounds(grid) {
  const { widthCells, heightCells, resolution, originX, originY, originYaw } = grid ?? {}
  if (![widthCells, heightCells].every(v => Number.isSafeInteger(v) && v > 0)
      || ![resolution, originX, originY, originYaw].every(Number.isFinite) || resolution <= 0) return null
  return { width: widthCells * resolution, height: heightCells * resolution, originX, originY, originYaw }
}

export function outsidePoints(map, points) {
  return points.flatMap((p, i) => mapContainsPoint(map, p) ? [] : ['P' + (i + 1)])
}

export function pointConflict(p) {
  if (p?.pointTask?.manualApproval) return '到点人工确认尚未接通，请取消该选项后再保存'
  if (p?.navigationMode === 1 && (p.mode === 'STAIR' || p.gait === 0x3003 || p.speed !== 1))
    return '自主导航仅允许平地低速，请核对点位配置'
  return ''
}

export function configConflicts(points) {
  const groups = new Map()
  points.forEach((p, i) => {
    const reason = pointConflict(p)
    if (!reason) return
    if (!groups.has(reason)) groups.set(reason, [])
    groups.get(reason).push(i + 1)
  })
  return Array.from(groups, ([reason, indices]) => {
    const ranges = []
    for (let i = 0; i < indices.length; i++) {
      const start = indices[i]
      while (indices[i + 1] === indices[i] + 1) i++
      ranges.push(start === indices[i] ? 'P' + start : 'P' + start + '–P' + indices[i])
    }
    return reason + '（' + indices.length + ' 点，' + ranges.join('、') + '）'
  })
}

export function samePointActions(expected, actual) {
  if (!Array.isArray(expected) || !Array.isArray(actual) || expected.length !== actual.length) return false
  return expected.every((p, index) => {
    const result = actual[index]
    return !!p && !!result && (p.pointInfo ?? 1) === (result.pointInfo ?? 1)
      && (p.pointTask?.action ?? 'NONE') === (result.pointTask?.action ?? 'NONE')
      && (p.pointTask?.waitMs ?? 0) === (result.pointTask?.waitMs ?? 0)
      && (p.pointTask?.manualApproval ?? false) === (result.pointTask?.manualApproval ?? false)
  })
}
