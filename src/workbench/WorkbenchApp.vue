<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, provide, ref, shallowRef, watch } from 'vue'
import {
  Activity, BatteryMedium, Bell, Bot, Camera, ClipboardList, Compass, Cpu, Crosshair, ExternalLink, FileClock, Focus, Gamepad2,
  Gauge, Keyboard, Layers3, Map, OctagonAlert, PanelLeftClose, PanelLeftOpen, Pause, Play, Radio,
  RotateCcw, Route, SlidersHorizontal, Users,
} from 'lucide-vue-next'
import { createConsoleStore, consoleKey } from '../m20-console/store'
import { createThemePreference } from '../m20-console/themes'
import { verified, legacyAvailable } from '../m20-console/capabilities'
import { mapSwitchRequest } from './workbenchMapSwitch'
import { isDashboardView, m20Views, readSection, recordPageOnReturn, sectionHistoryState, sectionUrl, reviewTarget } from './workbenchNavigation'
import LiveDeviceActions from './LiveDeviceActions.vue'
import QuickStop from '../m20-console/QuickStop.vue'
import DirectFeedback from '../m20-console/DirectFeedback.vue'
import AppearanceSettings from './AppearanceSettings.vue'
import PersonEventsPanel from '../pose-demo/features/pose-demo/PersonEventsPanel.vue'
import { usePoseDemo } from '../pose-demo/features/pose-demo/usePoseDemo.js'
import { mapSignature } from '../m20-console/mapPose'
import ControlDeck from './ControlDeck.vue'
import CurrentMapPicker from './CurrentMapPicker.vue'
import LayerCheckboxes from './LayerCheckboxes.vue'
import RobotConnectionCard from './RobotConnectionCard.vue'
import RobotPoseCard from './RobotPoseCard.vue'
import RobotPowerCard from './RobotPowerCard.vue'
import WorkbenchRobotStatus from './WorkbenchRobotStatus.vue'
import WorkbenchTopicRecording from './WorkbenchTopicRecording.vue'
import WorkbenchVideoRecording from './WorkbenchVideoRecording.vue'
import OccupancyStage from './map/OccupancyStage.vue'
import SceneCoordinates from './map/SceneCoordinates.vue'
import { occupancyAppearance } from './map/mapAppearance.js'
import { useLocalMapAssets } from './map/useLocalMapAssets.js'
import { useWorkbenchSimulation } from './simulation.js'
import InspectionTasks from './tasks/InspectionTasks.vue'
import { useInspectionTasks } from './tasks/useInspectionTasks.js'
import { poseProblem } from './poseWindow.js'
import { useWorkbenchOdometry } from './useWorkbenchOdometry'
import { useWorkbenchMapCatalog } from './useWorkbenchMapCatalog'

const PointCloudStage = defineAsyncComponent(() => import('./map/PointCloudStage.vue'))
const WorkbenchReplayScene = defineAsyncComponent(() => import('./map/WorkbenchReplayScene.vue'))
const WorkbenchSceneOverlays = defineAsyncComponent(() => import('./map/WorkbenchSceneOverlays.vue'))
const WorkbenchVideoMonitor = defineAsyncComponent(() => import('./WorkbenchVideoMonitor.vue'))
const WorkbenchLiveScene = defineAsyncComponent(() => import('./map/WorkbenchLiveScene.vue'))
const M20Console = defineAsyncComponent(() => import('../m20-console/M20Console.vue'))

const pageTabs = {
  settings: [{ id: 'settings', label: '工作台外观' }, { id: 'm20-settings', label: 'M20 检测设置' }],
}
const legacyLinks = {
  'm20-tasks': [{ label: '高级任务与执行日志', path: '/route-tasks.html' }],
}

function isLocalWorkbench(id) {
  return id === 'workbench' || id === 'simulation'
}

const inspectionTaskStore = useInspectionTasks()
const {
  maps, mapId, routeId, map, routes, route, connected, picking, candidate, localized, pose, running,
  mapping, emergency, speed, completed, notice, toggleConnection, toggleEmergency, setArchivedMaps, selectMap,
  pickPose, propose, confirmPose, resetPose, selectRoute, startRoute, stopRoute, startMap, saveMap, move, release,
} = useWorkbenchSimulation(inspectionTaskStore.tasks)

const connectedAt = ref(null)
const connectionClock = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})
watch(connected, value => { connectedAt.value = value ? new Date() : null }, { flush: 'sync' })

const railKey = 'm20-workbench-rail-collapsed'
const appearanceKey = 'm20-workbench-appearance'
const cloudStyleKey = 'm20-workbench-cloud-style'
const liveViewKey = 'm20-workbench-live-view'
const collapsed = ref(initialCollapsed())
const appearanceNotice = ref('')
const cloudNotice = ref('')
const appearancePreference = ref(initialAppearance())
const cloudStyle = ref(initialCloudStyle())
const systemColorScheme = window.matchMedia('(prefers-color-scheme: dark)')
const systemAppearance = ref(systemColorScheme.matches ? 'dark' : 'light')
const appearance = computed(() => appearancePreference.value === 'system' ? systemAppearance.value : appearancePreference.value)
const locationState = shallowRef(readSection(window.location.href))
const history = window.history
const entryPosition = () => Number.isSafeInteger(history.state?.m20Position) ? history.state.m20Position : null
let position = entryPosition() ?? 0
let restoring = false
const restorePage = ref(0)
function replaceEntry(href, records) {
  history.replaceState(sectionHistoryState(history.state, position, records), '', href)
}
if (entryPosition() === null || history.state?.m20Records || locationState.value.href !== window.location.href) {
  replaceEntry(locationState.value.href)
}
const activeSection = computed(() => locationState.value.view)
const taskRouteId = computed(() => locationState.value.editorId)
const m20ConsoleRef = ref(null)
const taskList = ref(null)
const { theme, select: selectTheme, notice: themeNotice } = createThemePreference()
const store = createConsoleStore()
provide(consoleKey, store)
const readScope = computed(() => Object.hasOwn(m20Views, activeSection.value) ? 'full'
  : ['workbench', 'tasks'].includes(activeSection.value) ? 'map' : 'paused')
watch(readScope, value => store.setScope(value), { immediate: true, flush: 'sync' })
onBeforeUnmount(() => { store.invalidateOperations(); store.stop() })
const realWorkbench = computed(() => activeSection.value === 'workbench')
const recordingDestination = ref(null)
const recordingVisible = computed(() => realWorkbench.value && Boolean(recordingDestination.value))
const odometry = useWorkbenchOdometry(realWorkbench)
const realRobot = ref(null)
const liveDeck = ref(null)
const liveTab = ref('navigation')
const liveScene = ref(null)
const currentMapPicker = ref(null)
const realTasks = computed(() => activeSection.value === 'tasks')
const tasksVisible = computed(() => realTasks.value || activeSection.value === 'simulation-tasks')
const usesRobotMaps = computed(() => readScope.value !== 'paused')
const { catalog: mapCatalog, catalogError, catalogReadAt, refresh: refreshMapCatalog } = useWorkbenchMapCatalog(usesRobotMaps)
const mapSwitching = ref(false)
const liveRouteChoices = computed(() => catalogError.value || mapSwitching.value ? [] : currentMapPicker.value?.mapRoutes ?? [])
const liveRouteIds = ref(new globalThis.Map())
const lastPatrol = shallowRef(null)
const livePatrol = computed(() => currentMapPicker.value?.patrol)
const activePatrolRoute = computed(() => liveRouteChoices.value.find(item => item.id === livePatrol.value?.active?.route?.id))
const liveRoute = computed(() => {
  if (activePatrolRoute.value) return activePatrolRoute.value
  const routes = liveRouteChoices.value
  const id = liveRouteIds.value.get(mapCatalog.value?.activeId)
  // A single bound route may be displayed, but never start it or replace an explicit choice.
  return id === undefined && routes.length === 1 ? routes[0] : routes.find(item => item.id === id)
})
watch([livePatrol, () => liveRoute.value?.id], ([patrol, id]) => patrol?.selectPreflightRoute(id ?? ''), { immediate: true })
const routeExecution = computed(() => {
  const run = livePatrol.value?.snapshot
  const task = run?.task
  const route = liveRoute.value
  return route && run?.mapKey === mapCatalog.value?.activeId && task?.route?.id === route.id
    && (activePatrolRoute.value || task.route.version === route.version) ? task : null
})
const liveRoutePoints = computed(() => {
  const report = routeExecution.value
  const points = report?.route.points ?? liveRoute.value?.points
  const completed = Number.isInteger(report?.completedPoints) ? report.completedPoints : 0
  return points?.map((point, index) => ({ ...point, visited: index < completed }))
})
watch(() => activePatrolRoute.value?.id, id => { if (id) selectLiveRoute(id) })
function selectLiveRoute(id) {
  const key = mapCatalog.value?.activeId
  if (key && liveRouteIds.value.get(key) !== id) {
    store.invalidateOperations()
    livePatrol.value?.clearStartFeedback()
    liveRouteIds.value.set(key, id)
  }
}
const sceneRevision = computed(() => mapCatalog.value?.revisions?.[mapCatalog.value.activeId])
const poseIssue = computed(() => mapSwitching.value ? '切图中，等待新位姿'
  : catalogError.value || poseProblem(odometry.value, mapCatalog.value))
const mapScenePose = shallowRef(null)
watch([odometry, poseIssue], ([pose, issue], [previous]) => {
  if (issue) mapScenePose.value = null
  else if (pose !== previous) mapScenePose.value = pose
})
watch([() => odometry.value?.mapId, () => odometry.value?.mapRevision], ([id, revision]) => {
  if (id && (id !== mapCatalog.value?.activeId || revision !== sceneRevision.value)) void refreshMapCatalog()
})
const simulationView = computed(() => activeSection.value === 'simulation')
const simulationArea = computed(() => simulationView.value || activeSection.value === 'simulation-tasks')
const simulationStopped = computed(() => simulationArea.value && emergency.value)
const liveView = ref(initialLiveView())
const livePicking = ref(false)
watch(livePicking, picking => {
  store.invalidateOperations()
  store.setPicking(picking)
}, { flush: 'sync' })
const liveMapping = computed(() => Boolean(currentMapPicker.value?.mapping))
watch(liveMapping, active => {
  if (active) {
    clearLivePick()
    liveView.value = 'scene'
  }
})
const livePreflight = computed(() => {
  if (livePicking.value) return { reason: '请先完成或退出重定位点选', action: 'exit-relocation' }
  if (mapSwitching.value) return { reason: '切图结果待确认，请在「当前地图」中核对' }
  if (!livePatrol.value) return { reason: '正在读取巡检状态' }
  const result = livePatrol.value.preflight
  if (result?.action === 'relocate' && !livePickReady.value) return { ...result, action: 'refresh' }
  return result
})
function startLivePatrol() {
  if (!livePreflight.value && liveRoute.value) void livePatrol.value?.start(liveRoute.value.id)
}
const liveCandidate = ref(null)
const liveRaster = computed(() => liveScene.value?.relocationMap ?? null)
const relocationStatus = computed(() => currentMapPicker.value?.relocationStatus)
const livePickReady = computed(() => Boolean(liveRaster.value && liveRaster.value.id === mapCatalog.value?.activeId
  && !liveMapping.value && !mapSwitching.value && !catalogError.value && !relocationStatus.value?.uncertain))
const liveRelocationBlock = computed(() => {
  if (!livePicking.value || !liveCandidate.value) return ''
  if (!livePickReady.value) return '活动地图不可用，请重新点选'
  return currentMapPicker.value?.relocateBlock(liveCandidate.value, liveRaster.value.metadata) ?? '等待 GOS 状态'
})
watch([realWorkbench, liveView, livePickReady, liveRaster], ([visible, mode, available, grid], [, , , previousGrid]) => {
  if (!visible || mode !== 'raster' || !available || (previousGrid && grid !== previousGrid)) clearLivePick()
}, { flush: 'sync' })
watch(() => relocationStatus.value?.error, (error, previous) => {
  if (previous && error === '' && !relocationStatus.value?.pending) clearLivePick()
})
const localWorkbench = computed(() => isLocalWorkbench(activeSection.value))
const videoMonitor = computed(() => activeSection.value === 'video')
const m20Section = computed(() => m20Views[activeSection.value])
const reviewPage = computed(() => ['records', 'alerts', 'robots'].includes(m20Section.value))
const railSection = computed(() => ({ 'm20-tasks': 'tasks', 'simulation-tasks': 'simulation', 'm20-settings': 'settings', video: 'workbench' }[activeSection.value] || activeSection.value))
const currentPageTabs = computed(() => pageTabs[railSection.value])
const currentLegacyLinks = computed(() => legacyLinks[activeSection.value])
const tasksOpened = ref(tasksVisible.value)
const stage = ref(null)
const controlDock = ref(null)
const mapDock = ref(null)
const deck = ref(null)
const view = ref('scene')
const shortcut = ref('workbench')
const minimapOpen = ref(true)
const cameraOpen = ref(false)
const cameraEnlarged = ref(false)
const keyboardEnabled = ref(false)
const following = ref(false)
const sceneTopView = ref(false)
const pointCount = ref(0)
const zoom = ref(1)
const cursor = ref(null)
const showingReplayPose = ref(false)
watch(realWorkbench, visible => {
  if (!visible) return
  keyboardEnabled.value = false
  release()
})
const {
  maps: replayMaps, catalogPhase: replayCatalogPhase, canReplay, isReady: replayReady,
  pose: replayPose, grid: replayGrid, cloud: replayCloud,
  inspectionRoute: replayRoute, people: replayPeople, phase: replayPhase, error: replayError,
  playing: replayPlaying, togglePlayback: toggleReplay, pause: pauseReplay, restart: restartReplay, retry: retryReplay,
} = usePoseDemo({ selectedMapId: mapId, selectedRoute: route, active: simulationView, autoPlay: false })
const currentRobotPose = computed(() => showingReplayPose.value && route.value
  ? replayPose.value ?? pose.value
  : pose.value ?? replayPose.value)
const previewRoute = computed(() => route.value ? replayRoute.value ?? route.value : null)
const sceneRoute = computed(() => previewRoute.value?.points)
const replayLocked = computed(() => picking.value || running.value || mapping.value || emergency.value)
const replayScene = computed(() => canReplay.value && view.value === 'scene'
  && (replayPhase.value !== 'error' || map.value.replayOnly))
const assetView = computed(() => replayScene.value ? 'replay' : view.value)
const assetMap = computed(() => map.value.replayOnly ? undefined : map.value)
const { archivedMaps, raster, points, rasterStatus, cloudStatus, catalogStatus } = useLocalMapAssets(assetMap, assetView)
const taskMaps = computed(() => maps.value.filter(item => !item.replayOnly))
const archiveChoices = computed(() => {
  const nativeIds = new Set(archivedMaps.value.map(item => item.id))
  const bundledArchives = replayMaps.value.filter(item => !nativeIds.has(item.id)).map(toReplayArchive).filter(Boolean)
  return [...archivedMaps.value, ...bundledArchives]
})
const displayedRaster = computed(() => map.value.replayOnly && view.value === 'raster' ? replayRaster(replayGrid.value) : raster.value)
watch(archiveChoices, setArchivedMaps)
watch(mapId, () => {
  showingReplayPose.value = false
  pointCount.value = 0
  cursor.value = null
  following.value = false
  zoom.value = 1
})

const robots = [
  { id: 'indoor', name: '室内巡检狗 · 3D', transport: '127.0.0.1:8770', namespace: 'indoor' },
  { id: 'outdoor', name: '室外巡检狗 · 3D', transport: '127.0.0.1:8770', namespace: 'outdoor' },
]
const robotId = ref(robots[0].id)
const robot = computed(() => robots.find(item => item.id === robotId.value))
const railGroups = [
  { label: '作业控制', items: [
    { id: 'overview', label: '巡检总览', icon: Compass },
    { id: 'workbench', label: '实时工作台', icon: Activity },
  ] },
  { label: '巡检业务', items: [
    { id: 'tasks', label: '巡检任务', icon: Route },
    { id: 'maps', label: '地图场景', icon: Map },
    { id: 'records', label: '巡检记录', icon: FileClock },
    { id: 'alerts', label: '告警中心', icon: Bell },
    { id: 'rfid', label: 'RFID 管理', icon: Radio },
    { id: 'personnel', label: '人员档案', icon: Users },
  ] },
  { label: '调试与系统', items: [
    { id: 'simulation', label: '仿真测试', icon: Cpu },
    { id: 'robots', label: '机器狗管理', icon: Bot },
    { id: 'settings', label: '系统配置', icon: SlidersHorizontal },
  ] },
]
const fromSimulation = computed(() => simulationArea.value || (videoMonitor.value && locationState.value.returnView === 'simulation'))
function railLabel(item) {
  if (fromSimulation.value && item.id === 'tasks') return '实机巡检任务'
  if (fromSimulation.value && item.id === 'workbench') return '实机工作台'
  return item.label
}
const shortcuts = computed(() => [
  { id: 'workbench', label: fromSimulation.value ? '仿真工作台' : '巡检工作台', icon: ClipboardList },
  { id: 'video', label: '视频监控', icon: Camera },
  ...(simulationView.value ? [{ id: 'manual', label: '仿真遥控', icon: Gamepad2 }]
    : fromSimulation.value ? [] : [{ id: 'current-map', label: '当前地图', icon: Map }]),
])

const rasterLayers = ref({ plan: true, grid: true, scan: false, cloud: false, route: true, robot: true, target: true, clean: true })
const sceneLayers = ref({ grid: true, plan: false, scan: false, cloud: true, route: true, robot: true })
const rasterLayerItems = [
  ['plan', '地图'], ['robot', '机器狗'], ['route', '路径'],
  ['target', '目标'], ['clean', '去毛刺'], ['scan', '激光'],
]
const sceneLayerItems = [
  ['grid', '网格'], ['plan', '2D地图'], ['scan', '实时扫描'],
  ['cloud', 'SLAM地图'], ['route', '轨迹/规划'], ['robot', '机器狗'],
]
const isRaster = computed(() => view.value === 'raster')
const poseMapReady = computed(() => {
  if (!map.value.archived) return true
  if (replayScene.value) return Boolean(replayGrid.value && replayCloud.value)
  return isRaster.value ? Boolean(displayedRaster.value) : Boolean(points.value?.length)
})
const temporaryScenePlan = computed(() => !isRaster.value && picking.value && !sceneLayers.value.plan
  && (!map.value.archived || Boolean(displayedRaster.value)))
const layers = computed(() => {
  if (isRaster.value) return rasterLayers.value
  const plan = sceneLayers.value.plan || temporaryScenePlan.value
  return { ...sceneLayers.value, plan, rasterFloor: plan, clean: rasterLayers.value.clean }
})
const rasterLegendColors = computed(() => {
  const { robot, route, scanHit } = occupancyAppearance(appearance.value)
  return { '--layer-robot': robot, '--layer-route': route, '--layer-scan': scanHit }
})

const metrics = computed(() => [
  { name: '运行状态', value: emergency.value ? '模拟急停' : mapping.value ? '建图中' : running.value ? '巡检中' : replayPlaying.value ? '回放中' : '待机监控', icon: Activity, kind: 'signal' },
  { name: '地图尺寸', value: `${map.value.widthCells ?? Math.round(map.value.width / .1)} × ${map.value.heightCells ?? Math.round(map.value.height / .1)}`, icon: Map, kind: 'map' },
  { name: '导航任务', value: running.value ? `${completed.value} / ${route.value.points.length}` : '—', icon: Route, kind: 'route' },
  { name: '底盘速度', value: speed.value.toFixed(2), unit: 'm/s', icon: Gauge, kind: 'speed' },
])
const realMetrics = computed(() => {
  const task = currentMapPicker.value?.task ?? routeExecution.value
  const operation = mapSwitching.value ? '切图中' : !realRobot.value ? '等待设备' : currentMapPicker.value?.mapping ? '建图中'
    : task?.status === 'RUNNING' ? '巡检中' : task?.status === 'PAUSED' ? '已暂停' : task?.status === 'SUCCEEDED' ? '巡检已完成' : '待机监控'
  const progress = task && Number.isFinite(task.completedPoints) && Number.isFinite(task.totalPoints)
    ? `${task.completedPoints} / ${task.totalPoints}` : '—'
  const charge = realRobot.value?.batteryPercent
  return [
    { name: '运行状态', value: operation, icon: Activity, kind: 'signal' },
    { name: '地图尺寸', value: liveScene.value?.gridSize || '—', icon: Map, kind: 'map' },
    { name: '导航任务', value: progress, icon: Route, kind: 'route' },
    { name: '设备电量', value: Number.isFinite(charge) && charge >= 0 && charge <= 100 ? `${charge}%` : '—', icon: BatteryMedium, kind: 'speed' },
  ]
})

const assetNotice = computed(() => {
  if (!map.value.archived) return ''
  const status = map.value.replayOnly ? replayPhase.value : isRaster.value ? rasterStatus.value : cloudStatus.value
  const asset = isRaster.value ? '栅格地图' : '点云'
  if (status === 'error') return `${asset}加载失败，可切换地图后重试。`
  if (status !== 'ready') return `正在加载${asset}…`
  if (!isRaster.value && !map.value.cloudPoints) return '此地图暂无点云。'
  return ''
})
const mapSummary = computed(() => {
  if (isRaster.value) return map.value.archived ? `归档栅格 · ${map.value.resolution} m/格` : '模拟栅格'
  const count = pointCount.value ? `${pointCount.value.toLocaleString('zh-CN')} 点` : ''
  if (map.value.archived) return count ? `归档点云 · ${count}` : '归档点云'
  return count || '正在准备点云'
})

watch(appearance, value => {
  document.documentElement.dataset.theme = value
  const themeColor = document.querySelector('meta[name="theme-color"]')
  themeColor?.setAttribute('content', value === 'light' ? '#eef3f8' : '#08111e')
}, { immediate: true })

function savePreference(key, value, feedback) {
  try {
    localStorage.setItem(key, value)
    feedback.value = ''
  } catch {
    feedback.value = '浏览器无法保存此偏好，仅本次页面有效。'
  }
}
watch(appearancePreference, value => savePreference(appearanceKey, value, appearanceNotice))
watch(cloudStyle, value => savePreference(cloudStyleKey, value, cloudNotice))

function updateSystemAppearance(event) {
  systemAppearance.value = event.matches ? 'dark' : 'light'
}
systemColorScheme.addEventListener('change', updateSystemAppearance)
onBeforeUnmount(() => systemColorScheme.removeEventListener('change', updateSystemAppearance))

function toReplayArchive({ id, label, metadata = {} }) {
  if (!metadata) return null
  const { width: widthCells, height: heightCells, resolution, originX, originY, originYaw } = metadata
  if (![widthCells, heightCells].every(value => Number.isSafeInteger(value) && value > 0)
    || ![resolution, originX, originY, originYaw].every(Number.isFinite) || resolution <= 0) return null
  return {
    id, label, archived: true, replayOnly: true, widthCells, heightCells, resolution,
    width: widthCells * resolution, height: heightCells * resolution, originX, originY, originYaw,
  }
}

function replayRaster(grid) {
  if (!grid) return undefined
  const { info: { width, height }, data } = grid
  const image = new Uint8Array(data.length)
  for (let row = 0; row < height; row++) {
    const start = row * width
    const imageStart = (height - row - 1) * width
    for (let column = 0; column < width; column++) {
      const cell = data[start + column]
      image[imageStart + column] = cell < 0 ? 128 : cell === 0 ? 255 : 0
    }
  }
  return image
}

function initialAppearance() {
  try {
    const saved = localStorage.getItem(appearanceKey)
    if (saved === 'light' || saved === 'system') return saved
  } catch { appearanceNotice.value = '浏览器存储不可用，外观仅本次页面有效。' }
  return 'dark'
}

function initialCloudStyle() {
  try {
    if (localStorage.getItem(cloudStyleKey) === 'pose-demo') return 'pose-demo'
  } catch { cloudNotice.value = '浏览器存储不可用，点云风格仅本次页面有效。' }
  return 'current'
}

function initialLiveView() {
  try { if (localStorage.getItem(liveViewKey) === 'raster') return 'raster' } catch { /* 使用默认视图。 */ }
  return 'scene'
}

function initialCollapsed() {
  try {
    const saved = localStorage.getItem(railKey)
    if (saved !== null) return saved === '1'
  } catch { /* 本次访问仍可折叠。 */ }
  return window.matchMedia('(max-width: 920px)').matches
}

function toggleRail() {
  collapsed.value = !collapsed.value
  try { localStorage.setItem(railKey, collapsed.value ? '1' : '0') } catch { /* 本次访问仍可折叠。 */ }
}

function selectView(value) {
  if (realWorkbench.value) {
    liveView.value = value
    try { localStorage.setItem(liveViewKey, value) } catch { /* 当前会话继续使用。 */ }
    return
  }
  if (view.value === value) return
  following.value = false
  sceneTopView.value = false
  pointCount.value = 0
  zoom.value = 1
  cursor.value = null
  view.value = value
}

function clearLivePick() {
  livePicking.value = false
  liveCandidate.value = null
}

function toggleLivePick() {
  if (livePicking.value) { clearLivePick(); return }
  if (!livePickReady.value || relocationStatus.value?.pending) return
  liveView.value = 'raster'
  liveCandidate.value = null
  livePicking.value = true
  void nextTick(() => showDock(mapDock.value))
}

function setLiveCandidate(value) {
  const grid = liveRaster.value
  if (!livePicking.value || !livePickReady.value || !grid || relocationStatus.value?.pending) return
  liveCandidate.value = value ? { ...value, z: 0, mapId: grid.id, mapKey: mapSignature(grid.metadata, grid.id) } : null
}

async function confirmLivePose() {
  const candidate = liveCandidate.value
  const grid = liveRaster.value
  if (!candidate || !grid || !livePicking.value || liveRelocationBlock.value || relocationStatus.value?.pending) return
  if (await currentMapPicker.value?.relocate(candidate, grid.metadata)) clearLivePick()
}

function handleConnection() {
  if (connected.value) {
    keyboardEnabled.value = false
    if (mapping.value) setScan(false)
  }
  toggleConnection()
}

function selectRobot(id) {
  if (robotId.value === id || !robots.some(item => item.id === id)) return
  if (connected.value) handleConnection()
  robotId.value = id
}

function handleEmergency() {
  if (!simulationArea.value) return
  if (!emergency.value) {
    keyboardEnabled.value = false
    if (mapping.value) setScan(false)
    pauseReplay()
  }
  toggleEmergency()
}

function showDock(dock) {
  dock?.focus({ preventScroll: true })
  dock?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
}

function activateShortcut(id) {
  if (id === 'video') {
    navigateSection('video', { returnView: fromSimulation.value ? 'simulation' : 'workbench' })
    return
  }
  if (videoMonitor.value) navigateSection(locationState.value.returnView)
  shortcut.value = id
  if (id === 'current-map') {
    liveDeck.value?.openTab('navigation')
    void nextTick(() => showDock(controlDock.value?.querySelector('.current-map')))
  } else if (id === 'workbench') {
    if (simulationView.value) {
      deck.value?.openTab('navigation')
      if (picking.value) pickPose()
    }
    void nextTick(() => showDock(mapDock.value))
  } else if (id === 'manual' && simulationView.value) {
    deck.value?.openTab('manual')
    void nextTick(() => showDock(controlDock.value))
  }
}

const destinationNames = {
  ...Object.fromEntries(railGroups.flatMap(group => group.items.map(item => [item.id, item.label]))),
  video: '视频监控', 'm20-tasks': '巡检任务', 'simulation-tasks': '仿真巡检任务', 'm20-settings': 'M20 检测设置',
}
function canNavigate(next) {
  if (activeSection.value === 'personnel' && next.view === 'personnel') return true
  if (m20ConsoleRef.value?.canLeave(destinationNames[next.view]) === false) return false
  if (tasksVisible.value && (next.view !== activeSection.value || next.editorId !== taskRouteId.value)
    && taskList.value?.canLeaveEditor() === false) return false
  return true
}

function showSection(next, page = 0) {
  store.invalidateOperations()
  const previous = activeSection.value
  restorePage.value = page
  locationState.value = next
  if (previous !== next.view) {
    liveTab.value = 'navigation'
    shortcut.value = 'workbench'
    keyboardEnabled.value = false
    release()
    if (picking.value && !simulationView.value) pickPose()
  }
  if (tasksVisible.value) tasksOpened.value = true
}

function syncSection() {
  const target = entryPosition()
  // A cancelled traversal must leave forward entries intact. Ignore only our own return.
  if (restoring) {
    restoring = false
    if (target === position && window.location.href === locationState.value.href) return
  }
  const next = readSection(window.location.href)
  if (!canNavigate(next)) {
    if (target !== null && target !== position && history.go) {
      restoring = true
      history.go(position - target)
    } else {
      // No known direction for an old bookmark or third-party history entry.
      replaceEntry(locationState.value.href)
    }
    return
  }
  position = target ?? 0
  const page = target === null ? 0 : recordPageOnReturn(next, history.state)
  if (target === null || next.href !== window.location.href) {
    replaceEntry(next.href, page ? { from: next.from, to: next.to, page } : undefined)
  }
  showSection(next, page)
}

function forgetRecordPage() {
  if (!restoring && activeSection.value === 'records') {
    restorePage.value = 0
    if (history.state?.m20Records) replaceEntry(locationState.value.href)
  }
}

function applyDashboardRange({ view, from, to, page }) {
  const current = locationState.value
  if (restoring || view !== current.view || !isDashboardView(view)) return
  const sameDates = from === current.from && to === current.to
  if (sameDates && view !== 'records') return
  // A successful query belongs to this history entry, without leaving the current operation.
  const href = sameDates ? current.href : sectionUrl(window.location.href, view, { from, to, metric: current.metric }).href
  replaceEntry(href, view === 'records' ? { from, to, page } : undefined)
  if (!sameDates) locationState.value = readSection(href)
}

function navigateSection(id, options = {}) {
  if (restoring) return false
  if (id === 'personnel' && activeSection.value === id) return true
  const next = readSection(sectionUrl(window.location.href, id, options).href)
  if (!canNavigate(next)) return false
  if (next.href !== window.location.href) {
    if (options.replace || id === 'm20') replaceEntry(next.href)
    else {
      history.pushState(sectionHistoryState(history.state, position + 1), '', next.href)
      position++
    }
  }
  showSection(next)
  if (next.view === 'workbench' && options.tab) void nextTick(() => focusControlTab(options.tab))
  window.scrollTo(0, 0)
  return true
}

function openChargeConfirmation() {
  const route = liveRoute.value
  if (!route) return focusControlTab('navigation')
  if (verified.charge && !mapSwitching.value && !store.chargeBlock()) {
    navigateSection('m20-tasks', { editorId: route.id, mode: 'CHARGE' })
  }
}

function focusControlTab(tab) {
  liveDeck.value?.openTab(tab)
  void nextTick(() => showDock(controlDock.value))
}
function onLiveTab(tab) {
  liveTab.value = tab
  store.invalidateOperations()
  if (tab !== 'navigation') clearLivePick()
}
const reviewNeeded = computed(() => store.pendingLaunch || mapSwitchRequest.value
  || (livePatrol.value?.needsReview && (!store.health.stale || store.settingsOperation.uncertain
    || store.configuration.uncertain || store.directOperation.uncertain)))
function reviewOperation() {
  const target = reviewTarget(store, mapSwitchRequest.value, store.configuration.uncertain
    ? store.configuration.target?.routeId || liveRoute.value?.id : liveRoute.value?.id)
  if (target.tab) focusControlTab(target.tab)
  else navigateSection(target.id, target.options)
}

function openTaskRoute(id) {
  navigateSection(activeSection.value, { editorId: id })
}

function closeTaskRoute() {
  navigateSection(activeSection.value, { replace: true })
}

function openLiveTaskPage(editRoutes = false) {
  navigateSection('tasks', { editorId: editRoutes ? liveRoute.value?.id : '' })
}

window.addEventListener('popstate', syncSection)
onBeforeUnmount(() => window.removeEventListener('popstate', syncSection))

function openRail(item) {
  if (fromSimulation.value && ['tasks','workbench'].includes(item.id)
    && !window.confirm('将离开仿真，进入'+railLabel(item)+'。确认切换到实机模式？')) return
  if (isDashboardView(item.id) && isDashboardView(activeSection.value)) {
    const { from, to } = locationState.value
    navigateSection(item.id, { from, to })
    return
  }
  if (item.id === 'tasks') {
    openLiveTaskPage()
    return
  }
  if (isLocalWorkbench(item.id)) {
    const returning = !localWorkbench.value
    if (!navigateSection(item.id)) return
    void nextTick(() => {
      if (activeSection.value !== item.id) return
      if (returning) showDock(mapDock.value)
      else activateShortcut('workbench')
    })
    return
  }
  if (item.id !== railSection.value || item.id === activeSection.value) navigateSection(item.id)
}

function toggleKeyboard() {
  keyboardEnabled.value = !keyboardEnabled.value
  if (keyboardEnabled.value) activateShortcut('manual')
}

function choosePose() {
  if (!picking.value) {
    if (!poseMapReady.value) return
    leaveRoutePlayback()
  }
  pickPose()
}

function leaveRoutePlayback() {
  pauseReplay()
  showingReplayPose.value = false
}

function showRoutePlayback() {
  release()
  if (map.value.archived && localized.value) resetPose()
  showingReplayPose.value = true
}

function toggleRoutePlayback() {
  if (!route.value || !replayReady.value || replayLocked.value) return
  if (!replayPlaying.value) showRoutePlayback()
  toggleReplay()
}

function restartRoutePlayback() {
  if (!route.value || !replayReady.value || replayLocked.value) return
  showRoutePlayback()
  restartReplay()
}

function startNavigation() {
  startRoute()
  if (running.value) leaveRoutePlayback()
}

function moveRobot(command) {
  leaveRoutePlayback()
  move(command)
}

function setScan(value) {
  rasterLayers.value.scan = value
  sceneLayers.value.scan = value
}

function startScanning() {
  startMap()
  if (mapping.value) {
    leaveRoutePlayback()
    setScan(true)
  }
}

function finishScanning(label) {
  saveMap(label)
  if (!mapping.value) setScan(false)
}

function freeView() {
  if (following.value) stage.value?.follow()
}

function setLayer(id, checked) {
  const preferences = isRaster.value ? rasterLayers.value : sceneLayers.value
  preferences[id] = checked
}
</script>

<template>
  <div class="app-frame" :class="{ 'rail-collapsed': collapsed, 'app-frame--video': videoMonitor,
    'app-frame--review': reviewPage,
    'app-frame--inspection': tasksVisible || ['tasks', 'maps', 'personnel'].includes(m20Section),
    'app-frame--simulation': simulationArea,
    'app-frame--settings': railSection === 'settings' || m20Section === 'rfid' }">
    <a class="skip-link" href="#main">跳到当前页面</a>
    <header class="app-header">
      <div class="platform">
        <button class="button rail-toggle" type="button" :aria-label="collapsed ? '展开功能栏' : '收起功能栏'"
          :aria-expanded="!collapsed" aria-controls="feature-rail" :title="collapsed ? '展开功能栏' : '收起功能栏'" @click="toggleRail">
          <component :is="collapsed ? PanelLeftOpen : PanelLeftClose" :size="19" stroke-width="1.7" />
        </button>
        <div class="platform-name">
          <span class="brand-mark"><Bot :size="22" :stroke-width="1.8" /></span>
          <h1>M20-inspection</h1>
        </div>
      </div>
      <div v-if="realWorkbench" class="system-controls">
        <span class="button device-switch real-device-state" role="status">
          <span class="light" :class="{ online: realRobot }"></span>{{ realRobot ? '已连接' : '未连接' }}
        </span>
        <span class="robot-picker">当前机器狗 <b>M20</b></span>
        <span class="system-mode">当前模式 <b>实机</b></span>
        <QuickStop />
      </div>
      <div v-else-if="simulationArea" class="system-controls simulation-controls">
        <button class="button device-switch" type="button" :aria-label="connected ? '断开模拟设备' : '连接模拟设备'"
          :aria-pressed="connected" @click="handleConnection">
          <span class="light" :class="{ online: connected }"></span>{{ connected ? '仿真已连接' : '仿真离线' }}
          <time v-if="connectedAt" :datetime="connectedAt.toISOString()" :title="connectedAt.toLocaleString('zh-CN', { hour12: false })">
            {{ connectionClock.format(connectedAt) }}
          </time>
        </button>
        <label class="robot-picker"><span>模拟机器狗</span>
          <select :value="robotId" aria-label="模拟机器狗" @change="selectRobot($event.target.value)">
            <option v-for="item in robots" :key="item.id" :value="item.id">{{ item.name }}</option>
          </select>
        </label>
        <span class="simulation-state" :class="{ stopped: emergency }" role="status">{{ emergency ? '模拟急停已触发' : '本地仿真' }}</span>
        <button class="button stop-toggle" type="button" :aria-pressed="emergency" @click="handleEmergency">
          <OctagonAlert :size="17" />{{ emergency ? '解除模拟急停' : '模拟急停' }}
        </button>
      </div>
    </header>

    <aside id="feature-rail" class="feature-rail" aria-label="功能栏">
      <nav class="rail-nav" aria-label="功能导航">
        <section v-for="group in railGroups" :key="group.label" class="rail-group" :aria-label="group.label">
          <div class="rail-group-label" aria-hidden="true">{{ group.label }}</div>
          <div class="rail-grid">
            <button v-for="item in group.items" :key="item.id" class="rail-entry" type="button"
              :aria-label="item.id === 'simulation' && simulationStopped ? '仿真测试，模拟急停已触发' : railLabel(item)"
              :title="railLabel(item)" :aria-current="item.id === railSection ? 'page' : undefined" @click="openRail(item)">
              <component :is="item.icon" class="rail-entry-icon" :size="18" :stroke-width="1.75" aria-hidden="true" />
              <span class="rail-entry-label" aria-hidden="true">{{ railLabel(item) }}</span>
              <span v-if="item.id === 'simulation' && simulationStopped" class="simulation-badge" aria-hidden="true">{{ collapsed ? '' : '模拟急停' }}</span>
            </button>
          </div>
        </section>
      </nav>
      <div v-if="simulationArea" class="rail-device" :title="`${robot.name} · ${connected ? '仿真已连接' : '仿真离线'}`">
        <span class="light" :class="{ online: connected }"></span>
        <div :aria-hidden="collapsed"><b>{{ robot.name }}</b><span>{{ connected ? '仿真已连接' : '仿真离线' }}</span></div>
      </div>
    </aside>

    <main id="main" class="workbench" :class="{ 'workbench--video': videoMonitor }" tabindex="-1">
      <header v-show="localWorkbench || videoMonitor" class="workbench-bar">
        <nav class="workbench-shortcuts" aria-label="工作台入口">
          <button v-for="item in shortcuts" :key="item.id" class="toolbar-button" type="button"
            :aria-pressed="(videoMonitor ? 'video' : shortcut) === item.id" @click="activateShortcut(item.id)">
            <component :is="item.icon" :size="16" :stroke-width="1.8" />{{ item.label }}
          </button>
        </nav>
        <div v-if="localWorkbench" class="workbench-tools">
          <div class="view-switch" role="group" aria-label="地图模式">
            <button class="toolbar-button" type="button" :aria-pressed="(realWorkbench ? liveView : view) === 'raster'" @click="selectView('raster')">{{ realWorkbench ? '实机 2D' : '2D 栅格' }}</button>
            <button class="toolbar-button" type="button" :aria-pressed="(realWorkbench ? liveView : view) === 'scene'" @click="selectView('scene')">{{ realWorkbench ? '实机 3D' : '3D 场景' }}</button>
          </div>
          <button v-if="realWorkbench" class="toolbar-button" type="button" @click="navigateSection('maps')"><Map :size="16" />实机地图管理</button>
          <button v-else class="toolbar-button keyboard-switch" type="button" :aria-pressed="keyboardEnabled" :disabled="emergency" @click="toggleKeyboard">
            <Keyboard :size="16" />模拟 WASD<span>{{ keyboardEnabled ? '已开启' : '已关闭' }}</span>
          </button>
        </div>
      </header>

      <WorkbenchVideoMonitor v-if="videoMonitor" :detection-preview="locationState.detection"
        @back="navigateSection('m20-settings')" />

      <div v-show="localWorkbench" class="dashboard">
        <section ref="mapDock" class="map-column" :class="{ 'map-column--replay': simulationView && replayScene }" tabindex="-1" aria-label="地图监控">
          <section class="metrics" aria-label="运行摘要">
            <article v-for="metric in (realWorkbench ? realMetrics : metrics)" :key="metric.name" class="panel metric" :class="`metric-${metric.kind}`">
              <span class="metric-icon"><component :is="metric.icon" :size="18" :stroke-width="1.7" /></span>
              <div class="metric-body"><h2>{{ metric.name }}</h2><div class="metric-reading"><strong>{{ metric.value }}</strong><small v-if="metric.unit">{{ metric.unit }}</small></div></div>
            </article>
          </section>

          <WorkbenchLiveScene v-if="realWorkbench" ref="liveScene" :mode="liveView" :pose="mapScenePose" :catalog-revision="sceneRevision" :active-map-id="mapCatalog?.activeId ?? ''"
            :catalog-error="catalogError || (mapCatalog && !mapCatalog.activeId ? '106 尚未报告活动地图' : '')"
            :appearance="appearance" :cloud-style="cloudStyle" :changing-map="mapSwitching"
            :mapping="liveMapping" :mapping-name="currentMapPicker?.mappingControls?.name"
            :picking="livePicking" :draft-pose="liveCandidate" :route="liveRoutePoints" @pose-picked="setLiveCandidate" />
          <template v-else>
          <WorkbenchReplayScene v-if="localWorkbench && replayScene" :key="mapId" :grid="replayGrid" :cloud="replayCloud"
            v-model:minimap-open="minimapOpen" v-model:camera-open="cameraOpen" v-model:camera-enlarged="cameraEnlarged"
            v-model:plan-visible="sceneLayers.plan" :pose="currentRobotPose" :route="previewRoute" :people="replayPeople"
            :phase="replayPhase" :error="replayError" :appearance="appearance" :cloud-style="cloudStyle"
            :picking="picking" :draft-pose="candidate" @pose-picked="propose" @retry="retryReplay" />

          <article v-else-if="localWorkbench" class="panel map-panel" aria-labelledby="map-heading">
            <header class="map-header">
              <div class="map-heading">
                <component :is="isRaster ? Map : Layers3" :size="21" :stroke-width="1.7" />
                <div><h2 id="map-heading">{{ isRaster ? '实时环境地图' : '三维点云与导航场景' }}</h2>
                  <div class="map-meta">{{ map.label }} <span>·</span> {{ mapSummary }}</div>
                </div>
              </div>
              <div class="map-actions" aria-label="地图视角">
                <span class="map-state"><span class="light" :class="{ online: connected && !map.archived }"></span>{{ map.archived ? '归档预览' : connected ? '模拟遥测' : '地图预览' }}</span>
                <button class="button view-button" type="button" :disabled="!currentRobotPose || picking" :aria-pressed="following" title="跟随机器人" @click="stage?.follow()"><Focus :size="14" />跟随</button>
                <button v-if="isRaster" class="button view-button" type="button" :aria-pressed="!following" @click="freeView">自由</button>
                <button v-else class="button view-button" type="button" :aria-pressed="sceneTopView"
                  :title="picking ? 'Z 轴俯视已锁定' : '俯视时右键拖动平移，左键拖动旋转'" @click="stage?.top()"><Compass :size="14" />Z 轴俯视</button>
                <button class="button view-button" type="button" @click="stage?.reset()"><RotateCcw :size="14" />重置视图</button>
              </div>
            </header>

            <div class="viewport" :class="isRaster ? 'viewport--raster' : 'viewport--scene'">
              <component :is="isRaster ? OccupancyStage : PointCloudStage" ref="stage" :map="map" :pose="currentRobotPose" :draft-pose="candidate"
                v-bind="isRaster ? { smoothFollow: canReplay, sceneStyle: true } : { cloudStyle, people: replayPeople }"
                :route="sceneRoute" :raster="displayedRaster ?? undefined" :points="points ?? undefined" :layers="layers"
                :picking="picking" :appearance="appearance" @pose-picked="propose"
                @cursor="cursor = $event" @count="pointCount = $event" @following="following = $event"
                @top-view="sceneTopView = $event" @zoom="zoom = $event" />
              <p v-if="assetNotice" class="map-asset-notice" role="status">{{ assetNotice }}</p>
              <div v-if="picking" class="pose-tag" role="status">
                <Crosshair :size="14" /><span>按下选坐标，拖向机器狗当前朝向</span>
                <span v-if="!isRaster" class="pose-assist">滚轮缩放 · 右键拖动平移</span>
                <span v-if="temporaryScenePlan" class="pose-assist">已临时显示 2D 地图</span>
              </div>
              <div class="map-scene-footer">
                <div class="map-layer-controls" :style="isRaster ? rasterLegendColors : undefined">
                  <LayerCheckboxes :items="isRaster ? rasterLayerItems : sceneLayerItems" :layers="layers"
                    :locked-layer="temporaryScenePlan ? 'plan' : undefined" @change="setLayer" />
                  <div v-if="isRaster" class="map-legend-row">
                    <div class="map-legend" role="group" aria-label="地图图例">
                      <span><i class="dot-robot" aria-hidden="true"></i>机器狗</span>
                      <span><i class="dot-scan" aria-hidden="true"></i>激光</span>
                      <span><i class="dot-route" aria-hidden="true"></i>路径</span>
                    </div>
                    <output class="map-zoom">缩放 {{ Math.round(zoom * 100) }}%</output>
                  </div>
                </div>
                <SceneCoordinates :pose="currentRobotPose" :cursor="cursor" />
              </div>
              <WorkbenchSceneOverlays v-if="!isRaster" :map="map" :pose="currentRobotPose" :route="sceneRoute" :raster="raster"
                v-model:minimap-open="minimapOpen" v-model:camera-open="cameraOpen" v-model:camera-enlarged="cameraEnlarged"
                :appearance="appearance" :speed="speed" :camera-connected="localWorkbench" />
            </div>
          </article>
          </template>
        </section>

        <aside ref="controlDock" class="instrument-column control-dock" tabindex="-1" aria-label="巡检控制与设备状态">
          <template v-if="realWorkbench">
            <DirectFeedback />
            <button v-if="reviewNeeded && liveTab !== 'navigation'" type="button" class="button review-operation" @click="reviewOperation">核对操作状态</button>
          </template>
          <ControlDeck v-if="realWorkbench" ref="liveDeck" live-mode :connected="Boolean(realRobot)" :localized="Boolean(realRobot?.localizationReady)"
            :mapping="liveMapping" :mapping-controls="currentMapPicker?.mappingControls" :pose-map-ready="livePickReady" :picking="livePicking" :candidate="liveCandidate"
            :relocation-status="relocationStatus" :relocation-block="liveRelocationBlock"
            :routes="liveRouteChoices" :route-id="liveRoute?.id ?? ''" :route-status="currentMapPicker?.routeStatus"
            :review-route="currentMapPicker?.reviewRoute" @review-route="id => navigateSection('tasks', {editorId:id})"
            :patrol="livePatrol" :patrol-preflight="livePreflight"
            @route-change="selectLiveRoute" @configure-routes="openLiveTaskPage(true)"
            @start-route="startLivePatrol" @live-tab="onLiveTab" @review-operation="reviewOperation"
            @patrol-action="livePatrol?.act($event)" @refresh-patrol="livePatrol?.refreshPreflight()"
            @start-map="currentMapPicker?.startMapping($event)" @save-map="currentMapPicker?.stopMapping()"
            @apply-saved-map="currentMapPicker?.applySavedMap()" @release-map-operation="currentMapPicker?.release()"
            @refresh-map-status="currentMapPicker?.refreshMapStatus()"
            @patrol-control="navigateSection('m20-tasks', { editorId: livePatrol?.active?.route?.id || liveRoute?.id })"
            @pick-pose="toggleLivePick" @confirm-pose="confirmLivePose" @live-destination="navigateSection($event)">
            <template #live-manual>
              <LiveDeviceActions :route-name="liveRoute?.name" :has-route="Boolean(liveRoute)" :switching="mapSwitching"
                @navigation="focusControlTab('navigation')" @charge="openChargeConfirmation" />
            </template>
            <template #current-map>
              <CurrentMapPicker ref="currentMapPicker" :catalog="mapCatalog" :catalog-error="catalogError" :catalog-read-at="catalogReadAt" :refresh-catalog="refreshMapCatalog" :odometry="mapScenePose"
                :last-patrol="lastPatrol" @patrol-change="lastPatrol = $event" @switching-change="mapSwitching = $event" />
            </template>
            <template #topic-recording>
              <div ref="recordingDestination" style="display: contents"></div>
            </template>
          </ControlDeck>
          <WorkbenchRobotStatus v-if="realWorkbench" :odometry="mapScenePose" :pose-issue="poseIssue" @telemetry="realRobot = $event" />
          <div v-show="simulationView" class="instrument-column">
          <ControlDeck ref="deck" :maps="maps" :map-id="mapId" :route-id="routeId" :routes="routes" :connected="connected"
            :archive-preview="Boolean(map.archived)" :pose-map-ready="poseMapReady"
            :picking="picking" :candidate="candidate" :localized="localized" :running="running" :mapping="mapping" :emergency="emergency"
            :keyboard-enabled="keyboardEnabled" @map-change="selectMap" @route-change="selectRoute" @pick-pose="choosePose"
            @configure-routes="navigateSection('simulation-tasks')"
            @confirm-pose="confirmPose" @start-route="startNavigation" @stop-route="stopRoute" @start-map="startScanning"
            @save-map="finishScanning" @move="moveRobot" @release="release" />
          <section class="panel replay-controls" aria-label="位姿回放">
            <h2>位姿回放</h2>
            <div class="replay-actions">
              <button class="button button-accent" type="button" :disabled="!route || !replayReady || replayLocked" @click="toggleRoutePlayback">
                <component :is="replayPlaying ? Pause : Play" :size="14" />{{ replayPlaying ? '暂停' : '播放' }}
              </button>
              <button class="button" type="button" :disabled="!route || !replayReady || replayLocked" @click="restartRoutePlayback"><RotateCcw :size="14" />重置位姿</button>
              <button v-if="replayPhase === 'error' && !replayScene" class="button" type="button" @click="retryReplay">重试加载地图</button>
            </div>
            <p v-if="emergency" class="replay-status" role="status">请先解除模拟急停，再手动播放。</p>
            <p v-else-if="!route" class="replay-status" role="status">选择巡检路线后可播放。</p>
          </section>
          <PersonEventsPanel v-if="canReplay || route" :events="replayPeople" />
          <RobotConnectionCard :connected="connected" :robot="robot" :robots="robots" @robot-change="selectRobot" @toggle="handleConnection" />
          <RobotPoseCard :connected="connected" :pose="map.archived ? null : pose" :speed="speed" />
          <RobotPowerCard :connected="connected" />
          <p v-if="catalogStatus === 'error'" class="notice" role="status">已有地图目录未能读取。</p>
          <div v-if="replayCatalogPhase === 'error'" class="notice" role="status">
            <span>归档位姿回放目录读取失败。</span><button class="button" type="button" @click="retryReplay">重试</button>
          </div>
          <p v-if="notice" class="notice" role="status"><span class="light" :class="{ online: connected }"></span>{{ notice }}</p>
          </div>
        </aside>
      </div>

      <Teleport :to="recordingDestination" :disabled="!recordingDestination">
        <WorkbenchTopicRecording :task="livePatrol?.active" :visible="recordingVisible" />
        <div v-show="recordingVisible">
          <WorkbenchVideoRecording :visible="recordingVisible" />
        </div>
      </Teleport>

      <div v-if="currentPageTabs || currentLegacyLinks" class="business-navigation">
        <nav v-if="currentPageTabs" class="view-switch" aria-label="栏目视图">
          <button v-for="tab in currentPageTabs" :key="tab.id" class="toolbar-button" type="button"
            :aria-pressed="activeSection === tab.id" @click="activeSection !== tab.id && navigateSection(tab.id)">{{ tab.label }}</button>
        </nav>
        <nav v-if="currentLegacyLinks" class="legacy-tools" aria-label="原 M20 功能">
          <template v-for="link in currentLegacyLinks" :key="link.path">
            <a v-if="legacyAvailable(link.path)" class="button" :href="`/legacy-open${link.path}`"
              target="_blank" rel="noopener noreferrer">{{ link.label }}<ExternalLink :size="13" /></a>
            <span v-else class="legacy-unavailable">{{ link.label }} · 外部页面尚未验证</span>
          </template>
        </nav>
      </div>

      <InspectionTasks ref="taskList" v-if="tasksOpened" v-show="tasksVisible" :active="tasksVisible" :real="realTasks"
        :catalog-read-at="catalogReadAt" :refresh-catalog="() => refreshMapCatalog(true)"
        :task-store="inspectionTaskStore" :robots="robots" :maps="taskMaps" :appearance="appearance"
        :cloud-style="cloudStyle" :catalog-status="catalogStatus" :route-id="taskRouteId" :map-catalog="mapCatalog" :map-catalog-error="catalogError"
        :emergency="emergency" :connected="connected" @emergency="handleEmergency"
        @open-route="openTaskRoute" @close-route="closeTaskRoute"
        @open-schedule="navigateSection('m20-tasks', { panel: 'schedule' })"
        @open-advanced="navigateSection('m20-tasks', { panel: 'routes' })"
        @open-run="id=>navigateSection('m20-tasks',{editorId:id})" />
      <AppearanceSettings v-if="activeSection === 'settings'" v-model="appearancePreference" v-model:cloud-style="cloudStyle"
        :appearance-notice="appearanceNotice" :cloud-notice="cloudNotice"
        :appearance="appearance" :business-theme="theme" :theme-notice="themeNotice" @update:business-theme="selectTheme" />

      <KeepAlive><M20Console ref="m20ConsoleRef" v-if="m20Section" :section="m20Section" :route-id="taskRouteId" :focus-dock="locationState.focusDock"
        :restore-page="restorePage" :record-entry="position" @access-lost="forgetRecordPage"
        :from="locationState.from" :to="locationState.to" :metric="locationState.metric" :href="locationState.href" @range-applied="applyDashboardRange"
        :requested-mode="locationState.mode" :panel="locationState.panel" :conflict="locationState.conflict" :theme="theme"
        :catalog-read-at="catalogReadAt" :refresh-catalog="() => refreshMapCatalog(true)"
        :map-catalog="mapCatalog" :map-catalog-error="catalogError" @navigate="navigateSection" /></KeepAlive>
    </main>
  </div>
</template>
