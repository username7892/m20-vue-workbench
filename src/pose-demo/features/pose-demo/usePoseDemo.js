import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { loadArchivedCloud, loadArchivedGrid, loadArchivedMaps } from '../m20/archivedMapAssets.js'

const playbackSpeed = 1.6

function makeTrack(points) {
  if (!Array.isArray(points) || points.length < 2 || !points.every(point =>
    [point.x, point.y, point.z].every(Number.isFinite))) throw new Error('模拟里程计路线格式无效。')

  const distance = [0]
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const segmentLength = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
    if (segmentLength <= 0) throw new Error('模拟里程计路线含重叠点。')
    distance.push(distance[i - 1] + segmentLength)
  }
  const first = points[0]
  const last = points[points.length - 1]
  const closed = Math.hypot(last.x - first.x, last.y - first.y, last.z - first.z) < 0.001
  return { points, distance, length: distance[distance.length - 1], closed }
}

function samplePose(track, travelled, mapId) {
  const loop = travelled % (track.closed ? track.length : 2 * track.length)
  const returning = !track.closed && loop >= track.length
  const offset = returning ? 2 * track.length - loop : loop
  const end = Math.max(1, track.distance.findIndex(distance => distance >= offset))
  const a = track.points[end - 1]
  const b = track.points[end]
  const ratio = (offset - track.distance[end - 1]) / (track.distance[end] - track.distance[end - 1])
  const dx = b.x - a.x
  const dy = b.y - a.y
  return {
    pose: {
      mapId,
      x: a.x + dx * ratio,
      y: a.y + dy * ratio,
      z: a.z + (b.z - a.z) * ratio,
      yaw: returning ? Math.atan2(-dy, -dx) : Math.atan2(dy, dx)
    },
    progress: {
      completedPoints: returning ? track.points.length : end + Number(ratio >= 1),
      segmentFraction: returning || ratio >= 1 ? 0 : ratio
    }
  }
}

export function usePoseDemo() {
  const maps = shallowRef([])
  const activeId = ref('')
  const scene = shallowRef(null)
  const sample = shallowRef(null)
  const pose = computed(() => sample.value?.pose || null)
  const phase = ref('idle')
  const error = ref('')
  const playRequested = ref(true)
  const playing = computed(() => playRequested.value && phase.value === 'ready')
  const grid = computed(() => scene.value?.grid || null)
  const cloud = computed(() => scene.value?.cloud || null)
  const inspectionRoute = computed(() => scene.value
    ? { points: scene.value.track.points, progress: sample.value?.progress }
    : null)
  let activeLoad
  let catalogLoad
  let animationFrame = 0
  let travelled = 0
  let lastSample = null

  function restart() {
    travelled = 0
    lastSample = null
    sample.value = scene.value ? samplePose(scene.value.track, 0, scene.value.id) : null
  }

  function animate(now) {
    if (playing.value && scene.value) {
      if (lastSample === null) lastSample = now
      const updateInterval = now - lastSample
      if (updateInterval >= 33) {
        travelled += Math.min(updateInterval, 100) * playbackSpeed / 1000
        sample.value = samplePose(scene.value.track, travelled, scene.value.id)
        lastSample = now
      }
    } else {
      lastSample = null
    }
    animationFrame = requestAnimationFrame(animate)
  }

  async function selectMap(id) {
    const entry = maps.value.find(map => map.id === id)
    if (!entry || (id === activeId.value && ['loading', 'ready'].includes(phase.value))) return
    activeLoad?.abort()
    const controller = new AbortController()
    activeLoad = controller
    activeId.value = id
    phase.value = 'loading'
    error.value = ''
    scene.value = null
    sample.value = null
    try {
      const track = makeTrack(entry.trajectory)
      const [loadedGrid, loadedCloud] = await Promise.all([
        loadArchivedGrid(entry, controller.signal), loadArchivedCloud(entry, controller.signal)
      ])
      if (controller.signal.aborted) return
      scene.value = { id, grid: loadedGrid, cloud: loadedCloud, track }
      restart()
      phase.value = 'ready'
    } catch (failure) {
      if (controller.signal.aborted) return
      controller.abort()
      error.value = failure.message
      phase.value = 'error'
    }
  }

  function togglePlayback() {
    if (phase.value === 'ready') playRequested.value = !playRequested.value
  }

  onMounted(async () => {
    phase.value = 'loading'
    catalogLoad = new AbortController()
    try {
      const entries = await loadArchivedMaps(catalogLoad.signal)
      if (catalogLoad.signal.aborted) return
      maps.value = entries
      void selectMap(entries.find(entry => entry.id.startsWith('louti-'))?.id || entries[0].id)
      animationFrame = requestAnimationFrame(animate)
    } catch (failure) {
      if (catalogLoad.signal.aborted) return
      error.value = failure.message
      phase.value = 'error'
    }
  })

  onUnmounted(() => {
    catalogLoad?.abort()
    activeLoad?.abort()
    cancelAnimationFrame(animationFrame)
  })

  return { maps, activeId, grid, cloud, pose, inspectionRoute, phase, error, playing, selectMap, togglePlayback, restart }
}
