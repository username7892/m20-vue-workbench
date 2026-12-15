// Keep one continuous series. Receive time is local to this browser and does
// not imply that the device clock is synchronized or the chassis is still.
export const poseExpiryMs = 2500
const axes = ['x', 'y', 'z']

export function poseProblem(pose, catalog) {
  if (!pose) return '等待 /ODOM 位姿数据'
  if (pose.frame !== 'map') return '位姿参考系与地图不符'
  if (!pose.mapId || pose.mapId !== catalog?.activeId) return '位姿与活动地图待同步'
  if (!pose.mapRevision || pose.mapRevision !== catalog.revisions?.[pose.mapId]) return '位姿与地图修订待同步'
  return ''
}

export function createPoseWindow() {
  const frames = []
  function clear() { frames.length = 0 }
  function push(pose) {
    if (pose?.frame !== 'map' || !pose.mapId || !pose.mapRevision ||
        ![pose.receivedAt, pose.x, pose.y, pose.z].every(Number.isFinite)) {
      clear()
      return null
    }
    const last = frames.at(-1)
    if (last && (last.mapId !== pose.mapId || last.mapRevision !== pose.mapRevision
      || pose.receivedAt < last.receivedAt || pose.receivedAt - last.receivedAt >= poseExpiryMs)) clear()
    frames.push(pose)
    while (frames.length > 1200 || pose.receivedAt - frames[0].receivedAt > 30000) frames.shift()
    const stats = {}
    for (const axis of axes) {
      const values = frames.map(sample => sample[axis])
      const min = Math.min(...values), max = Math.max(...values)
      stats[axis] = { min, max, range: max - min }
    }
    return { mapId: pose.mapId, mapRevision: pose.mapRevision, frame: pose.frame,
      start: frames[0].receivedAt, end: pose.receivedAt, count: frames.length, stats }
  }
  return { clear, push, samples: () => frames.slice() }
}
