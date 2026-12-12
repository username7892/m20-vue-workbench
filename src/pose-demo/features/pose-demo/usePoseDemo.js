import { computed, onMounted, onUnmounted, ref, shallowRef, toValue, watch } from 'vue'
import { loadArchivedCloud, loadArchivedGrid, loadArchivedMaps } from '../m20/archivedMapAssets.js'

const playbackSpeed = 1.6
const emptyPeople = Object.freeze([])

function makeTrack(points) {
  if (!Array.isArray(points) || !points.length || !points.every(point =>
    [point?.x, point?.y, point?.z].every(Number.isFinite))) return null

  const segments = []
  let length = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const segmentLength = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
    const end = length + segmentLength
    if (!Number.isFinite(end)) return null
    if (end === length) continue
    segments.push({ index: i, start: length, end })
    length = end
  }
  const first = points[0]
  const last = points[points.length - 1]
  const closed = Math.hypot(last.x - first.x, last.y - first.y, last.z - first.z) < 0.001
  return { points, segments, length, closed }
}

function samplePose(track, travelled, mapId, looped = true) {
  if (!track.length) {
    return {
      pose: { mapId, ...track.points[0], yaw: 0 },
      progress: { completedPoints: track.points.length, segmentFraction: 0 },
    }
  }
  const loop = looped ? travelled % (track.closed ? track.length : 2 * track.length) : Math.min(travelled, track.length)
  const returning = looped && !track.closed && loop >= track.length
  const offset = returning ? 2 * track.length - loop : loop
  const segment = track.segments.find(item => item.end >= offset) ?? track.segments.at(-1)
  const a = track.points[segment.index - 1]
  const b = track.points[segment.index]
  const ratio = Math.max(0, Math.min(1, (offset - segment.start) / (segment.end - segment.start)))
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
      completedPoints: returning || offset >= track.length ? track.points.length : segment.index + Number(ratio >= 1),
      segmentFraction: returning || ratio >= 1 ? 0 : ratio
    }
  }
}

function personEvent(id, index, pose, at, cameraDelay, personCount, tagCount) {
  const number = String(index + 1).padStart(2, '0')
  const rfidTags = Array.from({ length: tagCount }, (_, tagIndex) => ({
    epc: `E2801170000000000000${number}${String(tagIndex + 1).padStart(2, '0')}`,
    antenna: tagIndex % 2 + 1,
    rssi: -43 - 4 * tagIndex - index,
  }))
  return {
    id: `${id}-person-${number}`,
    label: `人员 ${number}`,
    x: pose.x,
    y: pose.y,
    z: pose.z,
    seenAt: at,
    cameraAt: at + cameraDelay,
    personCount,
    rfidTags,
    snapshotUrl: `${import.meta.env.BASE_URL}pose-demo-snapshots/personnel-${personCount}.webp`,
  }
}

function isFreeGround(grid, x, y) {
  const { width, height, resolution, origin } = grid.info
  const { z, w } = origin.orientation
  const yaw = 2 * Math.atan2(z, w)
  const dx = x - origin.position.x
  const dy = y - origin.position.y
  const sin = Math.sin(yaw)
  const cos = Math.cos(yaw)
  const column = Math.floor((dx * cos + dy * sin) / resolution)
  const row = Math.floor((-dx * sin + dy * cos) / resolution)
  const margin = Math.ceil(.18 / resolution)
  if (column < margin || column >= width - margin || row < margin || row >= height - margin) return false
  return [[0, 0], [0, -margin], [0, margin], [-margin, 0], [margin, 0]]
    .every(([offsetX, offsetY]) => grid.data[(row + offsetY) * width + column + offsetX] === 0)
}

function makePersonEvents(track, grid, mapId) {
  const duration = track.length / playbackSpeed
  const observations = [
    { at: Math.min(1.2, duration * .15), cameraDelay: 1.4, side: 1, personCount: 3, tagCount: 5 },
    { at: Math.min(5.8, duration * .55), cameraDelay: .9, side: -1, personCount: 2, tagCount: 3 },
  ]
  return observations.map(({ at, cameraDelay, side, personCount, tagCount }, index) => {
    const { pose } = samplePose(track, Math.min(at * playbackSpeed + 1.4, track.length), mapId)
    const offsets = [1.3 * side, .85 * side, -1.3 * side, -.85 * side, 0]
    const positions = offsets.map(distance => ({
      x: pose.x - Math.sin(pose.yaw) * distance,
      y: pose.y + Math.cos(pose.yaw) * distance,
    }))
    const position = positions.find(point => isFreeGround(grid, point.x, point.y)) ?? pose
    return personEvent(mapId, index, { ...position, z: pose.z }, at, cameraDelay, personCount, tagCount)
  })
}

function makeRoutePeople(track, mapId, routeId) {
  const bands = track.length >= 3 ? [[.17, .38], [.55, .86]] : [[.35, .7]]
  const events = []
  for (const [low, high] of bands) {
    let distance
    let pose
    for (let attempt = 0; attempt < 5; attempt++) {
      distance = track.length * (low + Math.random() * (high - low))
      pose = samplePose(track, distance, mapId, false).pose
      if (!events.some(event => Math.hypot(event.x - pose.x, event.y - pose.y) < .45)) break
      pose = null
    }
    if (!pose) continue
    const index = events.length
    const at = Math.max(.18, (distance - 1.4) / playbackSpeed)
    events.push(personEvent(`${mapId}-route-${routeId}`, index, pose, at, index ? .9 : 1.4, index ? 2 : 3, index ? 3 : 5))
  }
  return events
}

export function usePoseDemo({ selectedMapId, selectedRoute, active = true, autoPlay = true } = {}) {
  const controlled = selectedMapId !== undefined
  const controlledRoute = selectedRoute !== undefined
  const maps = shallowRef([])
  const standaloneId = ref('')
  const requestedId = computed(() => controlled ? toValue(selectedMapId) : standaloneId.value)
  const selectedEntry = computed(() => maps.value.find(entry => entry.id === requestedId.value) ?? null)
  const canReplay = computed(() => Boolean(selectedEntry.value))
  const catalogPhase = ref('idle')
  const catalogError = ref('')
  const scene = shallowRef(null)
  const scenePhase = ref('idle')
  const sceneError = ref('')
  const currentScene = computed(() => scenePhase.value === 'ready' && scene.value?.id === selectedEntry.value?.id ? scene.value : null)
  const assetsReady = computed(() => Boolean(currentScene.value))
  const customScenario = shallowRef(null)
  const routeGeometry = computed(() => {
    const route = toValue(selectedRoute)
    const mapId = requestedId.value
    if (!mapId || !route || (route.mapId && route.mapId !== mapId) || !Array.isArray(route.points)) return null
    const points = route.points.map(point => ({ x: point?.x, y: point?.y, z: point?.z ?? 0 }))
    if (!points.length || !points.every(point => [point.x, point.y, point.z].every(Number.isFinite))) return null
    return { mapId, routeId: route.id ?? '', points }
  })
  const routeKey = computed(() => routeGeometry.value ? JSON.stringify(routeGeometry.value) : '')
  const playbackScene = computed(() => controlledRoute ? customScenario.value : currentScene.value?.scenario ?? null)
  const displayScene = computed(() => playbackScene.value ?? currentScene.value?.scenario ?? null)
  const activeId = computed(() => displayScene.value?.id ?? selectedEntry.value?.id ?? '')
  const sample = shallowRef(null)
  const personEvents = shallowRef(emptyPeople)
  const people = computed(() => displayScene.value ? personEvents.value : emptyPeople)
  const pose = computed(() => displayScene.value ? sample.value?.pose ?? null : null)
  const phase = computed(() => {
    if (controlled) return canReplay.value ? scenePhase.value : 'idle'
    return catalogPhase.value === 'ready' ? scenePhase.value : catalogPhase.value
  })
  const error = computed(() => sceneError.value || catalogError.value)
  const playRequested = ref(autoPlay && !controlledRoute)
  const isReady = computed(() => Boolean(playbackScene.value))
  const playing = computed(() => Boolean(toValue(active)) && playRequested.value && isReady.value)
  const grid = computed(() => currentScene.value?.grid ?? null)
  const cloud = computed(() => currentScene.value?.cloud ?? null)
  const inspectionRoute = computed(() => displayScene.value
    ? { points: displayScene.value.track.points, progress: sample.value?.progress }
    : null)
  let activeLoad
  let catalogLoad
  let animationFrame = 0
  let travelled = 0
  let lastSample = null

  function restart() {
    travelled = 0
    lastSample = null
    personEvents.value = emptyPeople
    const displayed = displayScene.value
    sample.value = displayed ? samplePose(displayed.track, 0, displayed.id) : null
  }

  function updatePersonEvents(events, elapsed) {
    const previous = personEvents.value
    const visible = events.filter(event => event.seenAt <= elapsed).map((event, index) => {
      const cameraAt = event.cameraAt <= elapsed ? event.cameraAt : null
      if (previous[index]?.cameraAt === cameraAt) return previous[index]
      return {
        ...event,
        cameraAt,
        status: cameraAt === null ? 'detected' : 'recorded',
        snapshotUrl: cameraAt === null ? null : event.snapshotUrl,
      }
    })
    if (visible.length !== previous.length || visible.some((event, index) => event !== previous[index])) personEvents.value = visible
  }

  function animate(now) {
    animationFrame = 0
    const current = playbackScene.value
    if (!playing.value || !current) return
    animationFrame = requestAnimationFrame(animate)
    if (lastSample === null) lastSample = now
    const updateInterval = now - lastSample
    if (updateInterval < 33) return
    lastSample = now
    const end = current.end ?? Infinity
    travelled = Math.min(end, travelled + Math.min(updateInterval, 100) * playbackSpeed / 1000)
    sample.value = samplePose(current.track, travelled, current.id, current.end === undefined)
    if (playbackScene.value === current) updatePersonEvents(current.personEvents, travelled / playbackSpeed)
    if (travelled >= end) playRequested.value = false
  }

  async function loadMap(entry) {
    activeLoad?.abort()
    activeLoad = null
    scenePhase.value = entry ? 'loading' : 'idle'
    sceneError.value = ''
    scene.value = null
    if (!entry) return

    const controller = new AbortController()
    activeLoad = controller
    try {
      const { id } = entry
      const track = makeTrack(entry.trajectory)
      const [loadedGrid, loadedCloud] = await Promise.all([
        loadArchivedGrid(entry, controller.signal), loadArchivedCloud(entry, controller.signal)
      ])
      if (controller.signal.aborted) return
      const scenario = track ? { id, track, personEvents: makePersonEvents(track, loadedGrid, id) } : null
      scene.value = { id, grid: loadedGrid, cloud: loadedCloud, scenario }
      scenePhase.value = 'ready'
    } catch (failure) {
      if (controller.signal.aborted) return
      controller.abort()
      sceneError.value = failure.message
      scenePhase.value = 'error'
    } finally {
      if (activeLoad === controller) activeLoad = null
    }
  }

  function selectMap(id) {
    if (controlled || !maps.value.some(entry => entry.id === id)) return
    if (id === standaloneId.value) {
      if (scenePhase.value === 'error') return retry()
      return
    }
    standaloneId.value = id
  }

  function pause() {
    // A hidden workbench has playing=false even when playback would resume on return.
    playRequested.value = false
  }

  function togglePlayback() {
    if (!isReady.value) return
    if (travelled >= (playbackScene.value.end ?? Infinity)) restart()
    playRequested.value = !playRequested.value
  }

  async function loadCatalog() {
    catalogLoad?.abort()
    const controller = new AbortController()
    catalogLoad = controller
    catalogPhase.value = 'loading'
    catalogError.value = ''
    try {
      const entries = await loadArchivedMaps(controller.signal)
      if (controller.signal.aborted) return
      maps.value = entries
      if (!controlled) standaloneId.value = entries.find(entry => entry.id.startsWith('louti-'))?.id ?? entries[0].id
      catalogPhase.value = 'ready'
    } catch (failure) {
      if (controller.signal.aborted) return
      catalogError.value = failure.message
      catalogPhase.value = 'error'
    } finally {
      if (catalogLoad === controller) catalogLoad = null
    }
  }

  function retry() {
    if (catalogPhase.value === 'error') return loadCatalog()
    if (selectedEntry.value && scenePhase.value === 'error') return loadMap(selectedEntry.value)
  }

  function stopAnimation() {
    cancelAnimationFrame(animationFrame)
    animationFrame = 0
    lastSample = null
  }

  watch(routeKey, () => {
    if (!controlledRoute) return
    playRequested.value = false
    const geometry = routeGeometry.value
    const track = geometry && makeTrack(geometry.points)
    if (!track) {
      customScenario.value = null
      return
    }
    const events = makeRoutePeople(track, geometry.mapId, geometry.routeId)
    customScenario.value = {
      id: geometry.mapId,
      track,
      personEvents: events,
      end: Math.max(track.length, ...events.map(event => (event.cameraAt + .35) * playbackSpeed)),
    }
  }, { flush: 'sync', immediate: true })
  watch(displayScene, restart, { flush: 'sync', immediate: true })
  watch(selectedEntry, entry => {
    void loadMap(entry)
    if (controlled && !controlledRoute) playRequested.value = autoPlay
  }, { flush: 'sync' })
  watch(playing, value => {
    if (!value) stopAnimation()
    else if (!animationFrame) animationFrame = requestAnimationFrame(animate)
  }, { flush: 'sync' })

  onMounted(loadCatalog)

  onUnmounted(() => {
    catalogLoad?.abort()
    activeLoad?.abort()
    stopAnimation()
  })

  return {
    maps, activeId, canReplay, assetsReady, catalogPhase, grid, cloud, pose, inspectionRoute, people, phase, error,
    isReady, playing, selectMap, retry, togglePlayback, pause, restart,
  }
}
