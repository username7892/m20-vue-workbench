import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { mapContainsPoint } from './map/generateScene.js'

const initialMaps = [
  { id: 'assembly', label: '总装车间', width: 74, height: 48, seed: 15 },
  { id: 'outfitting', label: '舾装巡检区', width: 66, height: 42, seed: 42 },
  { id: 'materials', label: '物料转运区', width: 62, height: 46, seed: 76 },
]

function demoRoutesForMap(map) {
  if (map.archived) return []
  const make = proportions => proportions.map(([x, y]) => ({ x: x * map.width, y: y * map.height }))
  return [
    { id: 'perimeter', label: '车间外围巡检', points: make([[.12,.16],[.84,.16],[.84,.83],[.13,.83],[.12,.16]]) },
    { id: 'equipment', label: '设备通道巡检', points: make([[.12,.16],[.12,.5],[.83,.5],[.83,.84]]) },
  ]
}

const storageKey = 'm20-workbench-saved-scenes'
const patrolSpeed = 0.55

function savedMaps() {
  try {
    const available = JSON.parse(localStorage.getItem(storageKey) || '[]')
    return Array.isArray(available) ? available.filter(map => typeof map.id === 'string'
      && map.id.startsWith('saved-') && typeof map.label === 'string'
      && Number.isFinite(map.seed) && map.width > 0 && map.height > 0).slice(0, 12) : []
  } catch { return [] }
}

export function useWorkbenchSimulation(tasks) {
  const archivedMaps = ref([])
  const customMaps = ref(savedMaps())
  const maps = computed(() => [...archivedMaps.value, ...initialMaps, ...customMaps.value])
  const mapId = ref(initialMaps[0].id)
  const routeId = ref('')
  const connected = ref(false)
  const picking = ref(false)
  const candidate = ref(null)
  const localized = ref(false)
  const pose = ref(null)
  const running = ref(false)
  const mapping = ref(false)
  const emergency = ref(false)
  const speed = ref(0)
  const completed = ref(0)
  const notice = ref('')
  const map = computed(() => maps.value.find(item => item.id === mapId.value) || maps.value[0])
  const demoRoutes = computed(() => demoRoutesForMap(map.value))
  const routes = computed(() => {
    const currentMap = map.value
    const configured = tasks.value.filter(task => task?.mapId === currentMap.id && !task.gosRouteId
      && typeof task.id === 'string' && task.id && typeof task.name === 'string' && task.name.trim()
      && Array.isArray(task.points) && task.points.length > 0 && task.points.every(point => mapContainsPoint(currentMap, point)))
    return [...configured.map(task => ({ id: task.id, label: task.name, points: task.points })), ...demoRoutes.value]
  })
  const route = computed(() => running.value ? runningRoute : routes.value.find(item => item.id === routeId.value))
  let animation = 0
  let previous = 0
  let command = null
  let target = 0
  let runningRoute
  let selectedManually = false

  watch(route, value => {
    if (value || !routeId.value) return
    routeId.value = ''
    completed.value = 0
  })

  function setArchivedMaps(entries) {
    archivedMaps.value = entries
    if (entries.length && !selectedManually && !picking.value && !pose.value && !routeId.value && !mapping.value) {
      mapId.value = entries[0].id
    }
  }

  function release() {
    command = null
    if (!running.value) speed.value = 0
  }

  function disconnect() {
    release()
    running.value = false
    mapping.value = false
    connected.value = false
    picking.value = false
    candidate.value = null
    resetPose()
    speed.value = 0
    notice.value = '已断开模拟设备'
  }

  function toggleConnection() {
    if (connected.value) {
      disconnect()
      return
    }
    connected.value = true
    notice.value = '模拟设备已连接'
  }

  function toggleEmergency() {
    emergency.value = !emergency.value
    if (!emergency.value) {
      notice.value = '模拟急停已解除。回放和本地任务需手动继续。'
      return
    }
    running.value = false
    mapping.value = false
    release()
    notice.value = '模拟急停已触发。模拟导航、遥控和建图已停止，回放和本地任务已暂停。'
  }

  function selectMap(id) {
    const selected = maps.value.find(item => item.id === id)
    if (running.value || mapping.value || !selected) return
    selectedManually = true
    release()
    mapId.value = id
    routeId.value = ''
    candidate.value = null
    resetPose()
    completed.value = 0
    notice.value = ''
    picking.value = !selected.archived
  }

  function pickPose() {
    if (running.value || mapping.value) return
    release()
    picking.value = !picking.value
    if (!picking.value) candidate.value = null
  }

  function propose(value) {
    if (picking.value && value && [value.x, value.y, value.yaw].every(Number.isFinite)) candidate.value = value
  }

  function confirmPose() {
    const archived = map.value.archived
    if ((!archived && !connected.value) || !picking.value || !candidate.value || running.value || mapping.value || emergency.value) return
    pose.value = archived ? { ...candidate.value, z: 0, mapId: mapId.value } : { ...candidate.value }
    localized.value = true
    picking.value = false
    candidate.value = null
    notice.value = archived ? '归档预览位姿已确认' : '模拟初始位姿已确认'
  }

  function resetPose() {
    pose.value = null
    localized.value = false
  }

  function selectRoute(id) {
    if (!running.value && (id === '' || routes.value.some(item => item.id === id))) {
      routeId.value = id
      completed.value = 0
    }
  }

  function startRoute() {
    const selected = route.value
    if (map.value.archived || !connected.value || emergency.value || !localized.value || !selected || !pose.value
      || mapping.value || running.value || picking.value) return
    release()
    runningRoute = { ...selected, points: selected.points.map(point => ({ ...point })) }
    target = 0
    completed.value = 0
    running.value = true
    picking.value = false
    notice.value = '正在执行模拟巡检'
    schedule()
  }

  function stopRoute() {
    running.value = false
    speed.value = 0
    notice.value = '已停止模拟巡检'
  }

  function startMap() {
    if (map.value.archived || !connected.value || emergency.value || running.value || mapping.value) return
    release()
    picking.value = false
    candidate.value = null
    mapping.value = true
    notice.value = '正在采集模拟点云'
  }

  function saveMap(name) {
    if (!mapping.value) return
    const label = name?.trim() || `${map.value.label} · 采集`
    if (maps.value.some(item => item.label === label)) {
      notice.value = '地图名称已存在，请更换名称'
      return
    }
    const saved = { ...map.value, id: `saved-${Date.now()}`, label }
    customMaps.value = [...customMaps.value.slice(-11), saved]
    mapping.value = false
    try { localStorage.setItem(storageKey, JSON.stringify(customMaps.value)) } catch { /* 当前会话继续使用。 */ }
    selectMap(saved.id)
    notice.value = '已保存模拟地图'
  }

  function move(value) {
    if (map.value.archived || !connected.value || emergency.value || !localized.value || !pose.value || picking.value || running.value || mapping.value) return
    command = value
    schedule()
  }

  function schedule() {
    if (animation) return
    previous = performance.now()
    animation = requestAnimationFrame(frame)
  }

  function frame(now) {
    animation = 0
    const dt = Math.min(.15, (now - previous) / 1000)
    previous = now
    if (pose.value && running.value && route.value) {
      const next = route.value.points[target]
      if (!next) {
        running.value = false
        speed.value = 0
        notice.value = '模拟巡检已完成'
      } else {
        const dx = next.x - pose.value.x
        const dy = next.y - pose.value.y
        const distance = Math.hypot(dx, dy)
        const angle = Math.atan2(dy, dx)
        const metres = patrolSpeed * dt
        speed.value = patrolSpeed
        if (distance <= metres) {
          pose.value = { x: next.x, y: next.y, yaw: angle }
          target++
          completed.value = target
        } else {
          pose.value = { x: pose.value.x + dx * metres / distance, y: pose.value.y + dy * metres / distance, yaw: angle }
        }
      }
    } else if (pose.value && command) {
      const linear = Math.min(.65, Math.max(-.65, Number(command.linear) || 0))
      const yaw = pose.value.yaw + Math.max(-1.5, Math.min(1.5, Number(command.angular) || 0)) * dt
      pose.value = {
        x: Math.min(map.value.width - .5, Math.max(.5, pose.value.x + Math.cos(yaw) * linear * dt)),
        y: Math.min(map.value.height - .5, Math.max(.5, pose.value.y + Math.sin(yaw) * linear * dt)),
        yaw,
      }
      speed.value = Math.abs(linear)
    }
    if (running.value || command) animation = requestAnimationFrame(frame)
  }

  onBeforeUnmount(() => cancelAnimationFrame(animation))
  return {
    maps, mapId, routeId, map, routes, route, connected, picking, candidate, localized, pose, running,
    mapping, emergency, speed, completed, notice, toggleConnection, toggleEmergency, setArchivedMaps, selectMap, pickPose, propose, confirmPose, resetPose,
    selectRoute, startRoute, stopRoute, startMap, saveMap, move, release,
  }
}
