<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  Activity, Bell, Bot, Camera, ClipboardList, Compass, Cpu, Crosshair, FileClock, Focus, Gamepad2,
  Gauge, Keyboard, Layers3, Map, OctagonAlert, PanelLeftClose, PanelLeftOpen,
  RotateCcw, Route, SlidersHorizontal, X,
} from 'lucide-vue-next'
import AppearanceSettings from './AppearanceSettings.vue'
import CameraCard from './CameraCard.vue'
import ControlDeck from './ControlDeck.vue'
import LayerCheckboxes from './LayerCheckboxes.vue'
import RobotConnectionCard from './RobotConnectionCard.vue'
import RobotPoseCard from './RobotPoseCard.vue'
import RobotPowerCard from './RobotPowerCard.vue'
import OccupancyStage from './map/OccupancyStage.vue'
import { mapAppearance } from './map/mapAppearance.js'
import { useLocalMapAssets } from './map/useLocalMapAssets.js'
import { useWorkbenchSimulation } from './simulation.js'
import InspectionTasks from './tasks/InspectionTasks.vue'

const PointCloudStage = defineAsyncComponent(() => import('./map/PointCloudStage.vue'))

const {
  maps, mapId, routeId, map, routes, route, connected, picking, candidate, localized, pose, running,
  mapping, emergency, speed, completed, notice, toggleConnection, toggleEmergency, setArchivedMaps, selectMap,
  pickPose, propose, confirmPose, selectRoute, startRoute, stopRoute, startMap, saveMap, move, release,
} = useWorkbenchSimulation()

const railKey = 'm20-workbench-rail-collapsed'
const appearanceKey = 'm20-workbench-appearance'
const cloudStyleKey = 'm20-workbench-cloud-style'
const collapsed = ref(initialCollapsed())
const appearancePreference = ref(initialAppearance())
const cloudStyle = ref(initialCloudStyle())
const systemColorScheme = window.matchMedia('(prefers-color-scheme: dark)')
const systemAppearance = ref(systemColorScheme.matches ? 'dark' : 'light')
const appearance = computed(() => appearancePreference.value === 'system' ? systemAppearance.value : appearancePreference.value)
const activeSection = ref(sectionFromLocation())
const taskRouteId = ref(taskRouteFromLocation())
const tasksOpened = ref(activeSection.value === 'tasks')
const stage = ref(null)
const cameraDock = ref(null)
const controlDock = ref(null)
const mapDock = ref(null)
const deck = ref(null)
const view = ref('raster')
const shortcut = ref('workbench')
const poseDemoActive = computed(() => activeSection.value === 'workbench' && shortcut.value === 'pose')
const poseDemoUrl = computed(() => `${import.meta.env.BASE_URL}pose-demo.html?theme=${appearancePreference.value}`)
const pendingSection = ref('')
const keyboardEnabled = ref(false)
const following = ref(false)
const pointCount = ref(0)
const zoom = ref(1)
const cursor = ref(null)
const robotPose = computed(() => candidate.value || pose.value || undefined)
const { archivedMaps, raster, points, rasterStatus, cloudStatus, catalogStatus } = useLocalMapAssets(map, view)
watch(archivedMaps, setArchivedMaps)
watch(mapId, () => {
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
  ] },
  { label: '调试与系统', items: [
    { id: 'simulation', label: '仿真测试', icon: Cpu },
    { id: 'robots', label: '机器狗管理', icon: Bot },
    { id: 'settings', label: '系统配置', icon: SlidersHorizontal },
  ] },
]
const shortcuts = [
  { id: 'workbench', label: '巡检工作台', icon: ClipboardList },
  { id: 'manual', label: '遥控监控', icon: Gamepad2 },
  { id: 'camera', label: '机载相机', icon: Camera },
  { id: 'pose', label: '位姿演示', icon: Crosshair },
]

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
const layers = computed(() => isRaster.value ? rasterLayers.value : sceneLayers.value)
const activeRasterLayers = computed(() => rasterLayerItems.filter(([id]) => rasterLayers.value[id]).length)
const rasterLegendColors = computed(() => {
  const { route, routeLight, scanHit } = mapAppearance(appearance.value).plan
  return { '--layer-robot': routeLight, '--layer-route': route, '--layer-scan': scanHit }
})

const metrics = computed(() => [
  { name: '运行状态', value: emergency.value ? '急停' : mapping.value ? '建图中' : running.value ? '巡检中' : '待机监控', icon: Activity, kind: 'signal' },
  { name: '地图尺寸', value: `${map.value.widthCells ?? Math.round(map.value.width / .1)} × ${map.value.heightCells ?? Math.round(map.value.height / .1)}`, icon: Map, kind: 'map' },
  { name: '导航任务', value: running.value ? `${completed.value} / ${route.value.points.length}` : '—', icon: Route, kind: 'route' },
  { name: '底盘速度', value: speed.value.toFixed(2), unit: 'm/s', icon: Gauge, kind: 'speed' },
])

const assetNotice = computed(() => {
  if (!map.value.archived) return ''
  const status = isRaster.value ? rasterStatus.value : cloudStatus.value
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

watch(appearancePreference, value => {
  try { localStorage.setItem(appearanceKey, value) } catch { /* 本次访问仍可切换外观。 */ }
})

watch(cloudStyle, value => {
  try { localStorage.setItem(cloudStyleKey, value) } catch { /* 本次访问仍可切换配色。 */ }
})

function updateSystemAppearance(event) {
  systemAppearance.value = event.matches ? 'dark' : 'light'
}
systemColorScheme.addEventListener('change', updateSystemAppearance)
onBeforeUnmount(() => systemColorScheme.removeEventListener('change', updateSystemAppearance))

function initialAppearance() {
  try {
    const saved = localStorage.getItem(appearanceKey)
    if (saved === 'light' || saved === 'system') return saved
  } catch { /* 使用默认外观。 */ }
  return 'dark'
}

function initialCloudStyle() {
  try {
    if (localStorage.getItem(cloudStyleKey) === 'pose-demo') return 'pose-demo'
  } catch { /* 使用默认配色。 */ }
  return 'current'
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
  if (view.value === value) return
  following.value = false
  pointCount.value = 0
  zoom.value = 1
  cursor.value = null
  view.value = value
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
  if (!emergency.value) {
    keyboardEnabled.value = false
    if (mapping.value) setScan(false)
  }
  toggleEmergency()
}

function showDock(dock) {
  dock?.focus({ preventScroll: true })
  dock?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
}

function activateShortcut(id) {
  pendingSection.value = ''
  shortcut.value = id
  if (id === 'pose') {
    keyboardEnabled.value = false
    release()
    return
  }
  if (id === 'workbench') {
    deck.value?.openTab('navigation')
    if (picking.value) pickPose()
    void nextTick(() => showDock(mapDock.value))
  } else if (id === 'manual') {
    deck.value?.openTab('manual')
    void nextTick(() => showDock(controlDock.value))
  } else {
    void nextTick(() => showDock(cameraDock.value))
  }
}

function sectionFromLocation() {
  return new URLSearchParams(window.location.search).get('view') === 'tasks' ? 'tasks' : 'workbench'
}

function taskRouteFromLocation() {
  const query = new URLSearchParams(window.location.search)
  return query.get('view') === 'tasks' ? query.get('route') || '' : ''
}

function showSection(id, editorId = '') {
  activeSection.value = id
  taskRouteId.value = editorId
  pendingSection.value = ''
  if (id !== 'workbench') {
    if (shortcut.value === 'pose') shortcut.value = 'workbench'
    keyboardEnabled.value = false
    release()
  }
  if (id === 'tasks') tasksOpened.value = true
}

function syncSection() {
  showSection(sectionFromLocation(), taskRouteFromLocation())
}

function navigateSection(id, { editorId = '', replace = false } = {}) {
  const url = new URL(window.location.href)
  if (id === 'tasks') url.searchParams.set('view', 'tasks')
  else url.searchParams.delete('view')
  if (editorId) url.searchParams.set('route', editorId)
  else url.searchParams.delete('route')
  if (url.href !== window.location.href) {
    if (replace) window.history.replaceState(null, '', url)
    else window.history.pushState(null, '', url)
  }
  showSection(id, editorId)
  window.scrollTo(0, 0)
}

function openTaskRoute(id) {
  navigateSection('tasks', { editorId: id })
}

function closeTaskRoute() {
  navigateSection('tasks', { replace: true })
}

window.addEventListener('popstate', syncSection)
onBeforeUnmount(() => window.removeEventListener('popstate', syncSection))

function openRail(item) {
  if (item.id === 'workbench') {
    const returning = activeSection.value !== 'workbench'
    navigateSection('workbench')
    void nextTick(() => {
      if (returning) showDock(mapDock.value)
      else activateShortcut('workbench')
    })
    return
  }
  if (item.id === 'settings' || item.id === 'tasks') {
    navigateSection(item.id)
    return
  }
  pendingSection.value = pendingSection.value === item.label ? '' : item.label
}

function toggleKeyboard() {
  keyboardEnabled.value = !keyboardEnabled.value
  if (keyboardEnabled.value) activateShortcut('manual')
}

function chooseMap(id) {
  selectMap(id)
  if (picking.value) void nextTick(() => stage.value?.top())
}

function choosePose() {
  pickPose()
  if (picking.value && !isRaster.value) void nextTick(() => stage.value?.top())
}

function setScan(value) {
  rasterLayers.value.scan = value
  sceneLayers.value.scan = value
}

function startScanning() {
  startMap()
  if (mapping.value) setScan(true)
}

function finishScanning(label) {
  saveMap(label)
  if (!mapping.value) setScan(false)
}

function freeView() {
  if (following.value) stage.value?.follow()
}

function setLayer(id, checked) {
  layers.value[id] = checked
}

const decimal = value => Number.isFinite(value) ? value.toFixed(2) : '—'
</script>

<template>
  <div class="app-frame" :class="{ 'rail-collapsed': collapsed }">
    <a class="skip-link" href="#main">跳到{{ activeSection === 'tasks' ? '巡检任务' : '巡检工作台' }}</a>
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
      <div class="system-controls">
        <label class="robot-picker"><span>当前机器狗</span>
          <select :value="robotId" aria-label="当前机器狗" @change="selectRobot($event.target.value)">
            <option v-for="item in robots" :key="item.id" :value="item.id">{{ item.name }}</option>
          </select>
        </label>
        <span class="system-mode">当前模式 <b>{{ emergency ? '急停' : connected ? '模拟' : '离线' }}</b></span>
        <button class="button device-switch" type="button" :aria-label="connected ? '断开模拟设备' : '连接模拟设备'" @click="handleConnection">
          <span class="light" :class="{ online: connected }"></span>{{ connected ? '模拟在线' : '未连接' }}
        </button>
        <button class="button stop-toggle" type="button" :aria-pressed="emergency" @click="handleEmergency">
          <OctagonAlert :size="17" />{{ emergency ? '解除急停' : '急停' }}
        </button>
      </div>
    </header>

    <aside id="feature-rail" class="feature-rail" aria-label="功能栏">
      <nav class="rail-nav" aria-label="功能导航">
        <section v-for="group in railGroups" :key="group.label" class="rail-group" :aria-label="group.label">
          <div v-if="!collapsed" class="rail-group-label">{{ group.label }}</div>
          <button v-for="item in group.items" :key="item.id" class="rail-entry" type="button"
            :aria-label="item.label" :title="item.label" :aria-current="item.id === activeSection ? 'page' : undefined" @click="openRail(item)">
            <component :is="item.icon" :size="18" :stroke-width="1.75" /><span v-if="!collapsed">{{ item.label }}</span>
            <span v-if="!collapsed && item.id === 'alerts' && emergency" class="alert-count" aria-label="1 条告警">1</span>
          </button>
        </section>
      </nav>
      <div class="rail-device" :title="`${robot.name} · ${connected ? '模拟在线' : '未连接'}`">
        <span class="light" :class="{ online: connected }"></span>
        <div v-if="!collapsed"><b>{{ robot.name }}</b><span>{{ connected ? '模拟在线' : '未连接' }}</span></div>
      </div>
    </aside>

    <main id="main" class="workbench" :class="{ 'workbench--pose-demo': poseDemoActive }">
      <header v-show="activeSection === 'workbench'" class="workbench-bar">
        <nav class="workbench-shortcuts" aria-label="工作台入口">
          <button v-for="item in shortcuts" :key="item.id" class="toolbar-button" type="button" :aria-pressed="shortcut === item.id" @click="activateShortcut(item.id)">
            <component :is="item.icon" :size="16" :stroke-width="1.8" />{{ item.label }}
          </button>
        </nav>
        <div v-if="!poseDemoActive" class="workbench-tools">
          <div class="view-switch" role="group" aria-label="地图模式">
            <button class="toolbar-button" type="button" :aria-pressed="isRaster" @click="selectView('raster')">2D 栅格</button>
            <button class="toolbar-button" type="button" :aria-pressed="!isRaster" @click="selectView('scene')">3D 场景</button>
          </div>
          <button class="toolbar-button keyboard-switch" type="button" :aria-pressed="keyboardEnabled" :disabled="emergency" @click="toggleKeyboard">
            <Keyboard :size="16" />WASD 遥控<span>{{ keyboardEnabled ? '已开启' : '已关闭' }}</span>
          </button>
        </div>
      </header>

      <iframe v-if="poseDemoActive" :src="poseDemoUrl" class="pose-demo-frame" title="离线位姿演示"></iframe>

      <div v-show="activeSection === 'workbench' && !poseDemoActive" class="dashboard">
        <aside ref="cameraDock" class="instrument-column camera-dock" tabindex="-1" aria-label="机载设备">
          <CameraCard :connected="connected" :speed="speed" />
        </aside>

        <section ref="mapDock" class="map-column" tabindex="-1" aria-label="地图监控">
          <section class="metrics" aria-label="运行摘要">
            <article v-for="metric in metrics" :key="metric.name" class="panel metric" :class="`metric-${metric.kind}`">
              <span class="metric-icon"><component :is="metric.icon" :size="18" :stroke-width="1.7" /></span>
              <div class="metric-body"><h2>{{ metric.name }}</h2><div class="metric-reading"><strong>{{ metric.value }}</strong><small v-if="metric.unit">{{ metric.unit }}</small></div></div>
            </article>
          </section>

          <article class="panel map-panel" aria-labelledby="map-heading">
            <header class="map-header">
              <div class="map-heading">
                <component :is="isRaster ? Map : Layers3" :size="21" :stroke-width="1.7" />
                <div><h2 id="map-heading">{{ isRaster ? '实时环境地图' : '三维点云与导航场景' }}</h2>
                  <div class="map-meta">{{ map.label }} <span>·</span> {{ mapSummary }}</div>
                </div>
              </div>
              <div class="map-actions" aria-label="地图视角">
                <span class="map-state"><span class="light" :class="{ online: connected && !map.archived }"></span>{{ map.archived ? '归档预览' : connected ? '模拟遥测' : '地图预览' }}</span>
                <button class="button view-button" type="button" :disabled="!pose || picking" :aria-pressed="following" title="跟随机器人" @click="stage?.follow()"><Focus :size="14" />跟随</button>
                <button v-if="isRaster" class="button view-button" type="button" :aria-pressed="!following" @click="freeView">自由</button>
                <button v-else class="button view-button" type="button" @click="stage?.top()"><Compass :size="14" />俯视</button>
                <button class="button view-button" type="button" @click="stage?.reset()"><RotateCcw :size="14" />重置视图</button>
              </div>
            </header>

            <div class="viewport" :class="isRaster ? 'viewport--raster' : 'viewport--scene'">
              <component :is="isRaster ? OccupancyStage : PointCloudStage" ref="stage" :map="map" :pose="robotPose"
                v-bind="isRaster ? {} : { cloudStyle }"
                :route="route?.points" :raster="raster ?? undefined" :points="points ?? undefined" :layers="layers"
                :picking="picking" :appearance="appearance" @pose-picked="propose"
                @cursor="cursor = $event" @count="pointCount = $event" @following="following = $event" @zoom="zoom = $event" />
              <p v-if="assetNotice" class="map-asset-notice" role="status">{{ assetNotice }}</p>
              <output v-if="isRaster" class="map-hud">{{ metrics[1].value }} <span>·</span> 缩放 {{ Math.round(zoom * 100) }}%</output>
              <div v-if="picking" class="pose-tag" role="status"><Crosshair :size="14" />拖动设定位置和朝向</div>
              <div class="map-layer-controls" :style="isRaster ? rasterLegendColors : undefined">
                <LayerCheckboxes :items="isRaster ? rasterLayerItems : sceneLayerItems" :layers="layers" @change="setLayer" />
                <div v-if="isRaster" class="map-legend-row">
                  <div class="map-legend" role="group" aria-label="地图图例">
                    <span><i class="dot-robot" aria-hidden="true"></i>机器狗</span>
                    <span><i class="dot-scan" aria-hidden="true"></i>激光</span>
                    <span><i class="dot-route" aria-hidden="true"></i>路径</span>
                  </div>
                  <span class="layer-count" title="已启用图层">{{ activeRasterLayers }}/{{ rasterLayerItems.length }}</span>
                </div>
              </div>
              <output v-if="cursor" class="map-readout map-position" title="指针地图坐标">X {{ decimal(cursor.x) }} <span>Y {{ decimal(cursor.y) }}</span> m</output>
              <span v-else-if="isRaster && !picking" class="map-readout">滚轮缩放 · 拖动平移</span>
            </div>
          </article>
        </section>

        <aside ref="controlDock" class="instrument-column control-dock" tabindex="-1" aria-label="巡检控制与设备状态">
          <ControlDeck ref="deck" :maps="maps" :map-id="mapId" :route-id="routeId" :routes="routes" :connected="connected"
            :archive-preview="Boolean(map.archived)"
            :picking="picking" :candidate="candidate" :localized="localized" :running="running" :mapping="mapping" :emergency="emergency"
            :keyboard-enabled="keyboardEnabled" @map-change="chooseMap" @route-change="selectRoute" @pick-pose="choosePose"
            @confirm-pose="confirmPose" @start-route="startRoute" @stop-route="stopRoute" @start-map="startScanning"
            @save-map="finishScanning" @move="move" @release="release" />
          <RobotConnectionCard :connected="connected" :robot="robot" :robots="robots" @robot-change="selectRobot" @toggle="handleConnection" />
          <RobotPoseCard :connected="connected" :pose="pose" :speed="speed" />
          <RobotPowerCard :connected="connected" />
          <p v-if="catalogStatus === 'error'" class="notice" role="status">已有地图目录未能读取。</p>
          <p v-if="notice" class="notice" role="status"><span class="light" :class="{ online: connected }"></span>{{ notice }}</p>
        </aside>
      </div>

      <InspectionTasks v-if="tasksOpened" v-show="activeSection === 'tasks'" :active="activeSection === 'tasks'"
        :robots="robots" :maps="maps" :appearance="appearance" :cloud-style="cloudStyle" :catalog-status="catalogStatus" :route-id="taskRouteId"
        :emergency="emergency" @open-route="openTaskRoute" @close-route="closeTaskRoute" />
      <AppearanceSettings v-if="activeSection === 'settings'" v-model="appearancePreference" v-model:cloud-style="cloudStyle"
        :appearance="appearance" />

      <aside v-if="pendingSection" class="panel section-notice" aria-live="polite">
        <p><strong>{{ pendingSection }}</strong><span>{{ pendingSection === '告警中心' && emergency ? '模拟急停已触发' : '入口已预留，等待接入' }}</span></p>
        <button class="button" type="button" aria-label="关闭入口提示" @click="pendingSection = ''"><X :size="15" /></button>
      </aside>
    </main>
  </div>
</template>
