<template>
  <div class="card map-card" :class="{ 'map-card--compact': compact }">
    <div v-if="!compact || (viewControls && hasMap)" class="map-header" :class="{ 'card-header': !compact }">
      <div v-if="!compact" class="map-title">
        <UiIcon name="map" :size="19" />
        <div>
          <span>{{ usesMapPose ? 'MAP / POSE' : 'SLAM / NAV2' }}</span>
          <strong>{{ usesMapPose ? '二维栅格地图' : '实时环境地图' }}</strong>
        </div>
      </div>
      <div class="header-right">
        <span v-if="!compact" class="map-live" :class="{ active: connected && !usesMapPose && !statusLabel }"><i></i>{{ statusLabel || (usesMapPose ? '离线演示' : connected ? '实时' : '离线') }}</span>
        <span v-if="!compact && isNavigating" class="nav-status-mini">导航中</span>
        <div v-if="viewControls && hasMap" class="map-view-switch" role="group" aria-label="二维地图视角">
          <button
            type="button"
            :aria-pressed="viewMode === 'follow'"
            :disabled="!canFollow"
            :title="canFollow ? '把机器狗保持在画面中心' : '等待有效的机器狗定位'"
            @click="selectViewMode('follow')"
          >跟随</button>
          <button type="button" :aria-pressed="viewMode === 'free'" @click="selectViewMode('free')">自由</button>
        </div>
        <button v-if="!compact && manualActions && isNavigating" class="btn-mini btn-mini-pose" :class="{ active: isSettingPose }" @click="togglePoseMode">
          <UiIcon name="crosshair" :size="13" />初始定位
        </button>
        <button v-if="!compact && manualActions && isMapping" class="btn-mini btn-mini-save" @click="openSaveDialog" :disabled="isSaving">
          <UiIcon name="save" :size="13" />{{ isSaving ? '保存中…' : '保存地图' }}
        </button>
        <button v-if="!compact && hasMap" class="btn-mini" @click="resetView">
          <UiIcon name="refresh" :size="13" />重置视图
        </button>
      </div>
    </div>
    <div class="card-body" :style="compact ? { opacity: contentOpacity } : undefined">
      <div 
        v-if="shouldShowCanvas" 
        class="map-canvas-container"
        ref="containerRef"
        @wheel.prevent="onWheel"
        @mousedown="onMouseDown"
        @mousemove="onMouseMove"
        @mouseup="onMouseUp"
        @mouseleave="onMouseLeave"
        @touchstart.passive="onTouchStart"
        @touchmove.prevent="onTouchMove"
        @touchend="onMouseUp"
        @touchcancel="onTouchCancel"
        @dblclick="onDblClick"
        :style="{ cursor: isSettingPose || (manualActions && (isNavigating || multiPointMode)) ? 'crosshair' : (isDragging ? 'grabbing' : 'grab') }"
      >
        <canvas ref="mapCanvasRef" />
        <div v-if="!compact" class="map-info">
          <span v-if="mapInfo">{{ mapInfo.width }} × {{ mapInfo.height }} | 缩放: {{ (scale * 100).toFixed(0) }}%</span>
          <span v-else>无地图模式 | 缩放: {{ (scale * 100).toFixed(0) }}%</span>
        </div>
        
        <!-- 悬浮操作提示 -->
        <div v-if="manualActions && (isNavigating || multiPointMode) && !isSettingPose" class="map-overlay-hint hint-goal">
          {{ multiPointMode ? '双击地图可连续添加航点' : '双击地图设定导航目标点' }}
        </div>
        <div v-if="isSettingPose" class="map-overlay-hint hint-pose">
          按住地图拖动以设定初始位置和朝向
        </div>

        <!-- 导航实时反馈面板 -->
        <div v-if="isNavigating" class="map-overlay-feedback">
          <div class="feedback-item">
            <span class="fb-label">剩余距离</span>
            <span class="fb-value">{{ formattedDistance }}</span>
          </div>
          <div class="feedback-item">
            <span class="fb-label">预计时间</span>
            <span class="fb-value">{{ formattedETA }}</span>
          </div>
          <div v-if="!hasNavFeedback" class="fb-waiting">等待导航反馈...</div>
        </div>
      </div>
      <div v-else class="map-placeholder">
        <div class="placeholder-icon"><UiIcon name="map" :size="30" /></div>
        <strong>{{ usesMapPose ? '暂无栅格地图' : connected ? '等待环境数据' : '地图工作区未连接' }}</strong>
        <p>{{ usesMapPose ? '请选择地图以查看栅格与演示位姿。' : connected ? '正在等待 /map 或 /scan 话题数据，请启动建图或机器人传感器。' : '连接机器人后，这里将显示栅格地图、激光扫描与规划路径。' }}</p>
        <span v-if="!usesMapPose" class="placeholder-badge"><i :class="{ active: connected }"></i>{{ connected ? '等待话题数据' : '离线' }}</span>
      </div>

      <!-- 保存状态提示 -->
      <div v-if="saveMsg" class="save-toast" :class="saveSuccess ? 'save-toast-ok' : 'save-toast-err'">
        {{ saveMsg }}
      </div>
      
      <!-- 初始位置设置成功提示 -->
      <div v-if="settingMsg" class="save-toast save-toast-ok">
        {{ settingMsg }}
      </div>

      <!-- 单点导航到达提示 -->
      <div v-if="arriveMsg" class="save-toast save-toast-ok">
        {{ arriveMsg }}
      </div>
    </div>

    <!-- 保存地图对话框 -->
    <Teleport to="body">
      <div v-if="showSaveDialog" class="modal-overlay" @click.self="showSaveDialog = false">
        <div class="modal-box">
          <h3 class="modal-title">保存地图</h3>
          <p class="modal-desc">请输入要保存的地图名称：</p>
          <input
            ref="mapNameInputRef"
            v-model="mapNameInput"
            class="modal-input"
            type="text"
            placeholder="例如: my_room_map"
            @keydown.enter="confirmSave"
            @keydown.esc="showSaveDialog = false"
            maxlength="64"
          />
          <div class="modal-actions">
            <button class="btn-modal-cancel" @click="showSaveDialog = false">取消</button>
            <button class="btn-modal-confirm" @click="confirmSave" :disabled="!mapNameInput.trim()">确认保存</button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { API_BASE, apiFetch } from '../config.js'
import { drawInspectionRoute2D } from './inspectionRoute2D.js'
import { paintOccupancyRaster } from './occupancyRaster.js'
import UiIcon from './UiIcon.vue'

const props = defineProps({
  connected: Boolean,
  compact: Boolean,
  contentOpacity: { type: Number, default: 1 },
  viewControls: Boolean,
  statusLabel: { type: String, default: '' },
  mapData: Object,
  scanData: Object,
  tfData: Object,
  poseSource: { type: String, default: 'ros', validator: (value) => value === 'ros' || value === 'map' },
  mapPose: { type: Object, default: null },
  planData: Object,
  inspectionRoute: Object,
  isMapping: Boolean,
  isNavigating: Boolean,
  isSettingPose: Boolean,
  manualActions: { type: Boolean, default: true },
  multiPointMode: Boolean,
  waypoints: {
    type: Array,
    default: () => []
  },
  activeWaypoint: {
    type: Object,
    default: null
  },
  navFeedback: Object,
  layers: {
    type: Object,
    default: () => ({ map: true, scan: true, robot: true, path: true, goal: true })
  }
})

// === 保存地图 ===
const showSaveDialog = ref(false)
const mapNameInput = ref('')
const mapNameInputRef = ref(null)
const isSaving = ref(false)
const saveMsg = ref('')
const saveSuccess = ref(false)

// === 导航 ===
const goalPoint = ref(null)  // { x, y } in world (map) coords
const navPathPoints = ref([])  // Array of { x, y }

// === 初始位置 ===
const poseAnchor = ref(null)  // { x, y } 按下位置 (世界坐标)
const poseDrag = ref(null)    // { x, y } 拖动尾端 (世界坐标)
const settingMsg = ref('')
const arriveMsg = ref('')
const singleGoalReachedNotified = ref(false)
let arriveTimer = null

const emit = defineEmits(['goal-set', 'waypoint-add', 'waypoint-reached', 'initial-pose-set', 'update:isSettingPose'])
const waypointReachThreshold = 0.10
const reachedWaypointKey = ref('')

// === 导航反馈计算 ===
const formattedETA = computed(() => {
  if (!props.navFeedback || !props.navFeedback.estimated_time_remaining) return '-- s'
  const time = props.navFeedback.estimated_time_remaining
  const totalSeconds = time.sec + time.nanosec / 1e9
  if (totalSeconds < 0 || totalSeconds > 3600) return '-- s' // 过滤异常值
  return totalSeconds.toFixed(1) + ' s'
})

const formattedDistance = computed(() => {
  const feedbackDistance = props.navFeedback?.distance_remaining

  let poseDistance = null
  const target = props.multiPointMode ? props.activeWaypoint : goalPoint.value
  if (robotPose.value && target) {
    const dx = robotPose.value.x - target.x
    const dy = robotPose.value.y - target.y
    poseDistance = Math.sqrt(dx * dx + dy * dy)
  }

  const candidates = []
  if (typeof feedbackDistance === 'number' && Number.isFinite(feedbackDistance)) {
    if (feedbackDistance > 0.001 || poseDistance === null || poseDistance <= 0.35) {
      candidates.push(feedbackDistance)
    }
  }
  if (typeof poseDistance === 'number' && Number.isFinite(poseDistance)) {
    candidates.push(poseDistance)
  }
  if (candidates.length === 0) return '-- m'

  // 非常接近目标时显示 0，避免浮点抖动
  const minDistance = Math.min(...candidates)
  if (minDistance <= 0.03) return '0.00 m'
  return minDistance.toFixed(2) + ' m'
})

const hasNavFeedback = computed(() => {
  if (typeof props.navFeedback?.distance_remaining === 'number') return true
  const target = props.multiPointMode ? props.activeWaypoint : goalPoint.value
  return !!(robotPose.value && target)
})

function togglePoseMode() {
  emit('update:isSettingPose', !props.isSettingPose)
}

async function openSaveDialog() {
  mapNameInput.value = ''
  saveMsg.value = ''
  showSaveDialog.value = true
  await nextTick()
  mapNameInputRef.value?.focus()
}

async function confirmSave() {
  const name = mapNameInput.value.trim()
  if (!name) return
  showSaveDialog.value = false
  isSaving.value = true
  saveMsg.value = ''
  try {
    const res = await apiFetch(`${API_BASE}/save_map`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mapName: name })
    })
    const data = await res.json()
    saveSuccess.value = data.success
    saveMsg.value = data.success ? `地图已保存: ${name}` : `${data.error}`
  } catch (err) {
    saveSuccess.value = false
    saveMsg.value = '无法连接到本地控制服务'
  } finally {
    isSaving.value = false
    setTimeout(() => { saveMsg.value = '' }, 5000)
  }
}

const containerRef = ref(null)
const mapCanvasRef = ref(null)
const mapInfo = ref(null)

// 离屏 Canvas，用于存储渲染好的地图图像
let offscreenCanvas = null
let mapFitPending = true
let viewAdjusted = false

// 视图变换状态
const scale = ref(1.0)
const minScale = computed(() => props.compact ? 0.01 : 0.1)
const offsetX = ref(0)
const offsetY = ref(0)
const viewMode = ref('free')
let frameFollowRoute = false

// 机器人与雷达状态
const rosPose = ref(null)
const usesMapPose = computed(() => props.poseSource === 'map' || props.mapPose !== null)
const robotPose = computed(() => {
  if (!usesMapPose.value) return rosPose.value
  const pose = props.mapPose
  return pose && [pose.x, pose.y, pose.z, pose.yaw].every(Number.isFinite) ? pose : null
})
const canFollow = computed(() => Boolean(robotPose.value) && !props.isSettingPose)
const followingRobot = computed(() => canFollow.value && viewMode.value === 'follow')
const laserPoints = ref([]) // Array of { x, y } in map frame
const sensorOffset = ref({ x: 0, y: 0, yaw: 0 }) // { x, y, yaw } from base_link to sensor

// 交互状态
let isDragging = false
let lastMouseX = 0
let lastMouseY = 0

const shouldShowCanvas = computed(() => {
  if (usesMapPose.value) return Boolean(props.mapData?.info || robotPose.value)
  return props.connected && (props.mapData || props.scanData || props.tfData)
})

const hasMap = computed(() => {
  return props.mapData && props.mapData.info && props.mapData.data
})

/**
 * 获取当前的坐标系信息。如果有地图用地图的，没有则用虚拟的。
 */
function getEffectiveMapInfo() {
  if (props.mapData && props.mapData.info) {
    return props.mapData.info
  }
  // 虚拟坐标系：500x500 像素，0.05米分辨率 (25m x 25m 区域)
  // 原点设在中心 (12.5m, 12.5m)
  return {
    width: 500,
    height: 500,
    resolution: 0.05,
    origin: {
      position: { x: -12.5, y: -12.5, z: 0 }
    }
  }
}

/**
 * 将 OccupancyGrid 原始数据生成图像到离屏 Canvas
 */
function updateOffscreenCanvas(occupancyGrid) {
  const info = occupancyGrid.info
  const data = occupancyGrid.data
  const width = info.width
  const height = info.height

  if (!width || !height || !data || data.length === 0) return

  if (!offscreenCanvas) {
    offscreenCanvas = document.createElement('canvas')
  }
  paintOccupancyRaster(offscreenCanvas, occupancyGrid)
  
  mapInfo.value = { width, height, resolution: info.resolution }
  
  if (mapFitPending) {
    nextTick(() => {
      if (mapFitPending && !autoFit()) requestDraw()
    })
  } else {
    requestDraw()
  }
}

/**
 * 转换世界坐标 (米) 到地图图像像素坐标

 */
function worldToPixel(wx, wy) {
  const info = getEffectiveMapInfo()
  const origin = info.origin.position
  const ori = info.origin.orientation
  const res = info.resolution
  
  // 1. 相对于 origin 的平移偏移 (米)
  let dx = wx - origin.x
  let dy = wy - origin.y
  
  // 2. 处理地图原点本身可能有旋转的情况 (虽然大多数地图原点不旋转)
  if (ori && (Math.abs(ori.z) > 0.001 || Math.abs(ori.w - 1) > 0.001)) {
    const mapYaw = Math.atan2(2 * (ori.w * ori.z + ori.x * ori.y), 1 - 2 * (ori.y * ori.y + ori.z * ori.z))
    const cosY = Math.cos(-mapYaw)
    const sinY = Math.sin(-mapYaw)
    const tx = dx * cosY - dy * sinY
    const ty = dx * sinY + dy * cosY
    dx = tx
    dy = ty
  }
  
  // 3. 转换为像素，并处理 Y 轴翻转 (ROS Y 向上, Canvas Y 向下)
  return {
    x: dx / res,
    y: info.height - (props.poseSource === 'map' ? 0 : 1) - (dy / res)
  }
}

const routePoints = computed(() => props.inspectionRoute?.points)
const routeBounds = computed(() => {
  if (!Array.isArray(routePoints.value)) return null
  let left = Infinity
  let right = -Infinity
  let top = Infinity
  let bottom = -Infinity
  for (const point of routePoints.value) {
    if (!Number.isFinite(point?.x) || !Number.isFinite(point.y)) continue
    const { x, y } = worldToPixel(point.x, point.y)
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  return right > left || bottom > top ? { left, right, top, bottom } : null
})

function pointerToWorld(event, bounded = false) {
  const pointer = event.changedTouches?.[0] || event
  const rect = containerRef.value.getBoundingClientRect()
  const x = (pointer.clientX - rect.left - offsetX.value) / scale.value
  const y = (pointer.clientY - rect.top - offsetY.value) / scale.value
  const info = getEffectiveMapInfo()
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  if (bounded && (!props.mapData?.info || x < 0 || x >= info.width || y < 0 || y >= info.height)) return null
  const yaw = info.origin.orientation ? quatToYaw(info.origin.orientation) : 0
  const gridX = x * info.resolution
  const gridY = (info.height - (props.poseSource === 'map' ? 0 : 1) - y) * info.resolution
  return {
    x: info.origin.position.x + gridX * Math.cos(yaw) - gridY * Math.sin(yaw),
    y: info.origin.position.y + gridX * Math.sin(yaw) + gridY * Math.cos(yaw)
  }
}

let drawFrame = null
let lastFollowFrame = null

function requestDraw() {
  if (drawFrame !== null) return
  drawFrame = requestAnimationFrame((frameTime) => {
    drawFrame = null
    draw(frameTime)
  })
}

function fitFollowRoute(canvas, robot) {
  const bounds = routeBounds.value
  if (!bounds) return null
  const left = Math.min(bounds.left, robot.x)
  const right = Math.max(bounds.right, robot.x)
  const top = Math.min(bounds.top, robot.y)
  const bottom = Math.max(bounds.bottom, robot.y)
  const margin = 12
  const controlsInset = 46
  const width = canvas.width - 2 * margin
  const height = canvas.height - controlsInset - margin
  if (width <= 0 || height <= 0) return null
  const fittedScale = Math.min(width / (right - left), height / (bottom - top))
  const zoom = Math.max(minScale.value, Math.min(20, fittedScale * 0.84))
  // Keep the route in view when the robot moves close to either end.
  return {
    zoom,
    x: Math.min(canvas.width - margin - right * zoom, Math.max(margin - left * zoom, canvas.width / 2 - robot.x * zoom)),
    y: Math.min(canvas.height - margin - bottom * zoom, Math.max(controlsInset - top * zoom, controlsInset + height / 2 - robot.y * zoom)),
  }
}

function updateFollowView(canvas, frameTime) {
  const robot = worldToPixel(robotPose.value.x, robotPose.value.y)
  const framing = frameFollowRoute ? fitFollowRoute(canvas, robot) : null
  const targetScale = framing?.zoom ?? scale.value
  const targetX = framing?.x ?? (canvas.width / 2 - robot.x * scale.value)
  const targetY = framing?.y ?? (canvas.height / 2 - robot.y * scale.value)
  const dx = targetX - offsetX.value
  const dy = targetY - offsetY.value
  const zoomDelta = targetScale - scale.value
  if (framing) viewAdjusted = true
  if (props.compact && (Math.hypot(dx, dy) > 0.15 || Math.abs(zoomDelta) > targetScale * 0.001)) {
    const elapsed = lastFollowFrame === null ? 16 : Math.max(0, Math.min(32, frameTime - lastFollowFrame))
    const blend = 1 - Math.exp(-elapsed / 100)
    offsetX.value += dx * blend
    offsetY.value += dy * blend
    scale.value += zoomDelta * blend
    lastFollowFrame = frameTime
    requestDraw()
    return
  }
  lastFollowFrame = null
  offsetX.value = targetX
  offsetY.value = targetY
  scale.value = targetScale
}

function drawGoalMarker(ctx, waypoint, index, color) {
  const gp = worldToPixel(waypoint.x, waypoint.y)
  const r = 8 / scale.value
  ctx.strokeStyle = color
  ctx.lineWidth = 2 / scale.value
  ctx.beginPath()
  ctx.arc(gp.x, gp.y, r, 0, Math.PI * 2)
  ctx.stroke()

  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(gp.x, gp.y, r * 0.45, 0, Math.PI * 2)
  ctx.fill()

  const label = String(index + 1)
  ctx.font = `${12 / scale.value}px var(--font-mono)`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#ffffff'
  ctx.fillText(label, gp.x, gp.y)
}

/**
 * 绘图逻辑
 */
function draw(frameTime = performance.now()) {
  const canvas = mapCanvasRef.value
  const container = containerRef.value
  if (!canvas || !container?.clientWidth || !container.clientHeight) {
    lastFollowFrame = null
    return
  }

  if (canvas.width !== container.clientWidth) canvas.width = container.clientWidth
  if (canvas.height !== container.clientHeight) canvas.height = container.clientHeight
  if (followingRobot.value) updateFollowView(canvas, frameTime)
  else lastFollowFrame = null
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, canvas.width, canvas.height)

  const isMapVisible = props.layers.map && offscreenCanvas
  const isScanVisible = props.layers.scan && laserPoints.value.length > 0
  const isRobotVisible = props.layers.robot && robotPose.value

  ctx.save()
  ctx.translate(offsetX.value, offsetY.value)
  ctx.scale(scale.value, scale.value)
  ctx.imageSmoothingEnabled = props.compact && followingRobot.value
  
  // 1. 画地图 (如果有)
  if (isMapVisible) {
    ctx.drawImage(offscreenCanvas, 0, 0)
  } else if (!offscreenCanvas) {
    // 画一个淡紫色的十字准星表示虚拟原点
    ctx.strokeStyle = 'rgba(99, 102, 241, 0.2)'
    ctx.lineWidth = 1 / scale.value
    const center = worldToPixel(0, 0)
    ctx.beginPath()
    ctx.moveTo(center.x - 20/scale.value, center.y)
    ctx.lineTo(center.x + 20/scale.value, center.y)
    ctx.moveTo(center.x, center.y - 20/scale.value)
    ctx.lineTo(center.x, center.y + 20/scale.value)
    ctx.stroke()
  }

  // 2. 画雷达点 (红色)
  if (isScanVisible) {
    ctx.fillStyle = '#ff4444'
    for (const p of laserPoints.value) {
      const pix = worldToPixel(p.x, p.y)
      ctx.beginPath()
      ctx.arc(pix.x, pix.y, 1.5 / scale.value, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  if (props.inspectionRoute) {
    drawInspectionRoute2D(ctx, props.inspectionRoute, worldToPixel, scale.value, {
      showPath: props.layers.path !== false,
      showPoints: props.layers.goal !== false,
      compact: props.compact
    })
  }

  // 3. 画机器人 (蓝色箭头)
  if (isRobotVisible) {
    const pix = worldToPixel(robotPose.value.x, robotPose.value.y)
    const orientation = getEffectiveMapInfo().origin.orientation
    const mapYaw = usesMapPose.value && orientation ? quatToYaw(orientation) : 0
    ctx.save()
    ctx.translate(pix.x, pix.y)
    ctx.rotate(mapYaw - robotPose.value.yaw)
    
    ctx.fillStyle = '#6366f1'
    ctx.beginPath()
    ctx.moveTo(8 / scale.value, 0)
    ctx.lineTo(-6 / scale.value, -6 / scale.value)
    ctx.lineTo(-6 / scale.value, 6 / scale.value)
    ctx.closePath()
    ctx.fill()
    
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 1 / scale.value
    ctx.stroke()
    ctx.restore()
  }

  // 4. 画导航路径 (绿色折线)
  if (!props.inspectionRoute && props.layers.path !== false && navPathPoints.value.length > 1) {
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.8)'
    ctx.lineWidth = 2 / scale.value
    ctx.setLineDash([6 / scale.value, 3 / scale.value])
    ctx.beginPath()
    const first = worldToPixel(navPathPoints.value[0].x, navPathPoints.value[0].y)
    ctx.moveTo(first.x, first.y)
    for (let i = 1; i < navPathPoints.value.length; i++) {
      const pt = worldToPixel(navPathPoints.value[i].x, navPathPoints.value[i].y)
      ctx.lineTo(pt.x, pt.y)
    }
    ctx.stroke()
    ctx.setLineDash([])
  }

  // 5. 画目标点 / 航点
  if (!props.inspectionRoute && props.layers.goal !== false) {
    if (props.multiPointMode) {
      if (props.activeWaypoint) {
        drawGoalMarker(ctx, props.activeWaypoint, 0, '#f97316')
      }
      for (let i = 0; i < props.waypoints.length; i++) {
        drawGoalMarker(ctx, props.waypoints[i], i + (props.activeWaypoint ? 1 : 0), '#a78bfa')
      }
    } else if (goalPoint.value) {
      const gp = worldToPixel(goalPoint.value.x, goalPoint.value.y)
      const r = 8 / scale.value
      ctx.strokeStyle = '#a78bfa'
      ctx.lineWidth = 2 / scale.value
      ctx.beginPath()
      ctx.arc(gp.x, gp.y, r, 0, Math.PI * 2)
      ctx.stroke()
      ctx.fillStyle = 'rgba(167, 139, 250, 0.4)'
      ctx.beginPath()
      ctx.arc(gp.x, gp.y, r * 0.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = '#a78bfa'
      ctx.lineWidth = 1.5 / scale.value
      const cross = 14 / scale.value
      ctx.beginPath()
      ctx.moveTo(gp.x - cross, gp.y)
      ctx.lineTo(gp.x + cross, gp.y)
      ctx.moveTo(gp.x, gp.y - cross)
      ctx.lineTo(gp.x, gp.y + cross)
      ctx.stroke()
    }
  }

  // 6. 画初始位置箭头 (黄色)
  if (poseAnchor.value) {
    const ap = worldToPixel(poseAnchor.value.x, poseAnchor.value.y)
    const r = 8 / scale.value
    // 圆圈
    ctx.strokeStyle = '#fbbf24'
    ctx.fillStyle = 'rgba(251, 191, 36, 0.3)'
    ctx.lineWidth = 2 / scale.value
    ctx.beginPath()
    ctx.arc(ap.x, ap.y, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    // 方向箭头
    if (poseDrag.value) {
      const dp = worldToPixel(poseDrag.value.x, poseDrag.value.y)
      const dx = dp.x - ap.x
      const dy = dp.y - ap.y
      const len = Math.sqrt(dx * dx + dy * dy)
      if (len > 2) {
        const ux = dx / len
        const uy = dy / len
        const arrowLen = Math.max(len, 20 / scale.value)
        const ex = ap.x + ux * arrowLen
        const ey = ap.y + uy * arrowLen
        // 主轴线
        ctx.strokeStyle = '#fbbf24'
        ctx.lineWidth = 2.5 / scale.value
        ctx.beginPath()
        ctx.moveTo(ap.x, ap.y)
        ctx.lineTo(ex, ey)
        ctx.stroke()
        // 箭头头部
        const hw = 6 / scale.value
        const hl = 10 / scale.value
        ctx.fillStyle = '#fbbf24'
        ctx.beginPath()
        ctx.moveTo(ex, ey)
        ctx.lineTo(ex - ux * hl - uy * hw, ey - uy * hl + ux * hw)
        ctx.lineTo(ex - ux * hl + uy * hw, ey - uy * hl - ux * hw)
        ctx.closePath()
        ctx.fill()
      }
    }
  }

  ctx.restore()
}

// 监听图层配置变化
watch(() => props.layers, () => {
  requestDraw()
}, { deep: true })
watch([robotPose, usesMapPose, followingRobot], requestDraw, { deep: true })
watch(() => props.inspectionRoute, requestDraw)

// 监听导航路径变化
watch(() => props.planData, (newData) => {
  navPathPoints.value = (newData?.poses || []).map(p => p.pose?.position || p.position)
    .filter(p => Number.isFinite(p?.x) && Number.isFinite(p?.y))
  requestDraw()
}, { deep: true, immediate: true })

// ==================== TF 树管理 ====================
// 支持 map/odom/base_link 以及 FAST-LIO 的 camera_init/body 坐标链
// /tf 话题分别发布各段变换，我们需要缓存并组合它们

const tfTree = {}  // { 'parent|child': { translation, rotation } }

function quatToYaw(q) {
  return Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z))
}

/** 组合两个 TF: parent->middle + middle->child = parent->child */
function composeTf(tfA, tfB) {
  // tfA: parent -> middle,  tfB: middle -> child
  const yawA = quatToYaw(tfA.rotation)
  const cosA = Math.cos(yawA)
  const sinA = Math.sin(yawA)
  return {
    x: tfA.translation.x + (tfB.translation.x * cosA - tfB.translation.y * sinA),
    y: tfA.translation.y + (tfB.translation.x * sinA + tfB.translation.y * cosA),
    yaw: yawA + quatToYaw(tfB.rotation)
  }
}

/** 从 TF 树中查找从 fromFrame 到 toFrame 的变换（最多 3 层链式查找） */
function lookupTf(fromFrame, toFrame) {
  // 直接路径
  const directKey = `${fromFrame}|${toFrame}`
  if (tfTree[directKey]) {
    const tf = tfTree[directKey]
    return { x: tf.translation.x, y: tf.translation.y, yaw: quatToYaw(tf.rotation) }
  }
  
  // 两段路径: fromFrame -> middle -> toFrame
  for (const key in tfTree) {
    const [parent, child] = key.split('|')
    if (parent === fromFrame) {
      const secondKey = `${child}|${toFrame}`
      if (tfTree[secondKey]) {
        return composeTf(tfTree[key], tfTree[secondKey])
      }
    }
  }
  
  return null
}

// 处理 TF 数据：缓存所有变换段，然后组合查询
watch(() => props.tfData, (newData) => {
  if (!newData) {
    for (const key of Object.keys(tfTree)) delete tfTree[key]
    rosPose.value = null
    sensorOffset.value = { x: 0, y: 0, yaw: 0 }
    laserPoints.value = []
    requestDraw()
    return
  }
  if (!newData.transforms) return
  
  // 1. 将所有收到的 TF 存入树
  for (const tf of newData.transforms) {
    const key = `${tf.header.frame_id}|${tf.child_frame_id}`
    tfTree[key] = tf.transform
  }
  
  // 2. 查找机器人在地图坐标系中的位置 (map -> base_link)
  //    支持链: map -> odom -> base_link 或 map -> odom -> base_footprint
  let pose = lookupTf('map', 'base_link')
  if (!pose) pose = lookupTf('map', 'base_footprint')
  // 无地图时退回到 odom 坐标系
  if (!pose) pose = lookupTf('odom', 'base_link')
  if (!pose) pose = lookupTf('odom', 'base_footprint')
  if (!pose) pose = lookupTf('camera_init', 'body')
  
  if (pose) {
    rosPose.value = pose
  }

  // 3. 寻找传感器偏移 (base_link -> laser/base_scan)
  const scanFrame = props.scanData?.header?.frame_id || 'base_scan'
  let sOffset = lookupTf('base_link', scanFrame)
  if (!sOffset) sOffset = lookupTf('base_footprint', scanFrame)
  if (!sOffset) sOffset = lookupTf('body', scanFrame)
  if (sOffset) {
    sensorOffset.value = sOffset
  }

  requestDraw()
}, { deep: true })

// 处理雷达数据：计算打击点坐标
watch(() => props.scanData, (newData) => {
  if (!newData) {
    laserPoints.value = []
    requestDraw()
    return
  }
  if (!newData.ranges) return
  
  const points = []
  const pose = robotPose.value || { x: 0, y: 0, yaw: 0 }
  const offset = sensorOffset.value || { x: 0, y: 0, yaw: 0 }
  
  // 1. 计算传感器在地图坐标系中的绝对位置和朝向
  // 传感器在机器人的位置 = robotPose + rotated(sensorOffset)
  const cosR = Math.cos(pose.yaw)
  const sinR = Math.sin(pose.yaw)
  const sensorX = pose.x + (offset.x * cosR - offset.y * sinR)
  const sensorY = pose.y + (offset.x * sinR + offset.y * cosR)
  const sensorYaw = pose.yaw + offset.yaw
  
  // 2. 将雷达测距点转换为地图坐标
  for (let i = 0; i < newData.ranges.length; i++) {
    const r = newData.ranges[i]
    if (r < newData.range_min || r > newData.range_max || isNaN(r)) continue
    
    const angle = newData.angle_min + i * newData.angle_increment
    const totalAngle = sensorYaw + angle
    points.push({
      x: sensorX + r * Math.cos(totalAngle),
      y: sensorY + r * Math.sin(totalAngle)
    })
  }
  laserPoints.value = points
  requestDraw()
}, { deep: true })

function autoFit() {
  if (!offscreenCanvas || !containerRef.value) return false
  const container = containerRef.value
  const cw = container.clientWidth
  const ch = container.clientHeight
  const mw = offscreenCanvas.width
  const mh = offscreenCanvas.height
  if (cw === 0 || ch === 0) return false

  const padding = props.compact ? 12 : 40
  const fittedScale = Math.min((cw - padding) / mw, (ch - padding) / mh)
  const s = Math.max(minScale.value, Math.min(20, fittedScale))
  scale.value = s
  offsetX.value = (cw - mw * s) / 2
  offsetY.value = (ch - mh * s) / 2
  mapFitPending = false
  requestDraw()
  return true
}

function resetView() {
  viewAdjusted = false
  mapFitPending = true
  autoFit()
}

function selectViewMode(mode) {
  viewMode.value = mode
  frameFollowRoute = props.compact && mode === 'follow'
  requestDraw()
}

function zoomAt(newScale, x, y) {
  if (newScale !== scale.value) {
    viewAdjusted = true
    frameFollowRoute = false
  }
  if (!followingRobot.value || props.compact) {
    const focusX = followingRobot.value ? containerRef.value.clientWidth / 2 : x
    const focusY = followingRobot.value ? containerRef.value.clientHeight / 2 : y
    const multiplier = newScale / scale.value
    offsetX.value = focusX - (focusX - offsetX.value) * multiplier
    offsetY.value = focusY - (focusY - offsetY.value) * multiplier
  }
  scale.value = newScale
  requestDraw()
}

// ---- 事件处理 ----
function onWheel(e) {
  const zoomSpeed = 0.1
  const oldScale = scale.value
  const delta = -Math.sign(e.deltaY)
  const newScale = Math.max(minScale.value, Math.min(20, oldScale * (1 + delta * zoomSpeed)))
  
  // 获取鼠标在 Canvas 上的相对坐标
  const rect = containerRef.value.getBoundingClientRect()
  const mouseX = e.clientX - rect.left
  const mouseY = e.clientY - rect.top

  zoomAt(newScale, mouseX, mouseY)
}

function onMouseDown(e) {
  if (props.isSettingPose) {
    if (typeof e.button === 'number' && e.button !== 0) return
    poseAnchor.value = pointerToWorld(e, !props.manualActions)
    poseDrag.value = null
    requestDraw()
    return
  }
  isDragging = true
  lastMouseX = e.clientX
  lastMouseY = e.clientY
}

function onMouseMove(e) {
  if (props.isSettingPose && poseAnchor.value) {
    poseDrag.value = pointerToWorld(e)
    draw()
    return
  }
  if (!isDragging) return
  const dx = e.clientX - lastMouseX
  const dy = e.clientY - lastMouseY
  if (dx || dy) {
    viewAdjusted = true
    if (viewMode.value === 'follow') selectViewMode('free')
  }
  offsetX.value += dx
  offsetY.value += dy
  lastMouseX = e.clientX
  lastMouseY = e.clientY
  draw()
}

function onMouseUp(e) {
  if (props.isSettingPose && poseAnchor.value) {
    const anchor = poseAnchor.value
    const end = pointerToWorld(e) || poseDrag.value || anchor
    const dx = end.x - anchor.x
    const dy = end.y - anchor.y
    const hasDirection = Math.hypot(dx, dy) > 0.01

    if (hasDirection || props.manualActions) {
      emit('initial-pose-set', { ...anchor, yaw: hasDirection ? Math.atan2(dy, dx) : 0 })
      if (props.manualActions) {
        emit('update:isSettingPose', false)
        settingMsg.value = '已选择初始位置'
        setTimeout(() => { settingMsg.value = '' }, 3000)
      }
    }

    // 清除预览
    poseAnchor.value = null
    poseDrag.value = null
    draw()
    return
  }
  isDragging = false
}

function onMouseLeave(e) {
  if (props.manualActions) onMouseUp(e)
  else onTouchCancel()
}

// 双击设定导航目标点
function onDblClick(e) {
  if (!props.manualActions) return
  if (!props.isNavigating && !props.multiPointMode) return
  if (props.isSettingPose) return
  const { x: wx, y: wy } = pointerToWorld(e)
  if (props.multiPointMode) {
    emit('waypoint-add', { x: wx, y: wy })
  } else {
    if (arriveTimer) clearTimeout(arriveTimer)
    arriveTimer = null
    arriveMsg.value = ''
    singleGoalReachedNotified.value = false
    navPathPoints.value = []
    goalPoint.value = { x: wx, y: wy }
    emit('goal-set', { x: wx, y: wy })
  }
  draw()
}

// 触摸支持
let initialPinchDist = 0

function getPinchDist(e) {
  const dx = e.touches[0].clientX - e.touches[1].clientX
  const dy = e.touches[0].clientY - e.touches[1].clientY
  return Math.sqrt(dx * dx + dy * dy)
}

function getPinchCenter(e) {
  return {
    x: (e.touches[0].clientX + e.touches[1].clientX) / 2,
    y: (e.touches[0].clientY + e.touches[1].clientY) / 2
  }
}

function onTouchStart(e) {
  if (e.touches.length === 1) {
    onMouseDown(e.touches[0])
  } else if (e.touches.length === 2) {
    isDragging = false // 缩放时停止拖动
    poseAnchor.value = null
    poseDrag.value = null
    initialPinchDist = getPinchDist(e)
  }
}

function onTouchMove(e) {
  if (e.touches.length === 1) {
    onMouseMove(e.touches[0])
  } else if (e.touches.length === 2 && initialPinchDist > 0) {
    const dist = getPinchDist(e)
    const center = getPinchCenter(e)
    const rect = containerRef.value.getBoundingClientRect()
    
    const zoomFactor = dist / initialPinchDist
    const oldScale = scale.value
    const newScale = Math.max(minScale.value, Math.min(20, oldScale * zoomFactor))
    
    zoomAt(newScale, center.x - rect.left, center.y - rect.top)
    initialPinchDist = dist
  }
}

function onTouchCancel() {
  isDragging = false
  poseAnchor.value = null
  poseDrag.value = null
  requestDraw()
}

watch(containerRef, (container, _, onCleanup) => {
  if (!container) return
  let lastWidth = 0
  let lastHeight = 0
  const observer = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = container
    if (!width || !height) return
    if (props.compact && viewAdjusted && lastWidth && lastHeight) {
      offsetX.value += (width - lastWidth) / 2
      offsetY.value += (height - lastHeight) / 2
    }
    const resized = width !== lastWidth || height !== lastHeight
    lastWidth = width
    lastHeight = height
    const shouldFit = mapFitPending || (props.compact && resized && !viewAdjusted)
    if (!shouldFit || !autoFit()) requestDraw()
  })
  observer.observe(container)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })

watch(() => props.connected, (connected) => {
  if (connected) return
  if (!usesMapPose.value) {
    offscreenCanvas = null
    mapInfo.value = null
    mapFitPending = true
    viewAdjusted = false
  }
  navPathPoints.value = []
  goalPoint.value = null
  rosPose.value = null
  laserPoints.value = []
  sensorOffset.value = { x: 0, y: 0, yaw: 0 }
  poseAnchor.value = null
  poseDrag.value = null
  reachedWaypointKey.value = ''
  singleGoalReachedNotified.value = false
  arriveMsg.value = ''
  if (arriveTimer) clearTimeout(arriveTimer)
  arriveTimer = null
  for (const key of Object.keys(tfTree)) delete tfTree[key]
  requestDraw()
})

watch(() => props.mapData, (newData) => {
  if (newData && newData.info && newData.data) {
    updateOffscreenCanvas(newData)
  } else {
    offscreenCanvas = null
    mapInfo.value = null
    mapFitPending = true
    viewAdjusted = false
    requestDraw()
  }
}, { deep: true })

watch(() => props.multiPointMode, (enabled) => {
  if (enabled) {
    goalPoint.value = null
  }
  requestDraw()
})

watch(() => [props.waypoints, props.activeWaypoint, props.multiPointMode], () => {
  requestDraw()
}, { deep: true })

watch(() => props.activeWaypoint, (wp) => {
  if (!wp) {
    reachedWaypointKey.value = ''
    return
  }
  reachedWaypointKey.value = `${wp.x.toFixed(3)}_${wp.y.toFixed(3)}`
}, { deep: true })

watch(() => [robotPose.value, props.activeWaypoint, props.multiPointMode, props.isNavigating], () => {
  if (usesMapPose.value || !props.isNavigating || !props.multiPointMode) return
  if (!robotPose.value || !props.activeWaypoint) return
  const dx = robotPose.value.x - props.activeWaypoint.x
  const dy = robotPose.value.y - props.activeWaypoint.y
  const dist = Math.sqrt(dx * dx + dy * dy)
  if (dist <= waypointReachThreshold && reachedWaypointKey.value) {
    reachedWaypointKey.value = ''
    emit('waypoint-reached')
  }
}, { deep: true })

watch(() => [props.isNavigating, props.multiPointMode, goalPoint.value, robotPose.value, props.navFeedback], () => {
  if (usesMapPose.value || !props.isNavigating || props.multiPointMode || !goalPoint.value || singleGoalReachedNotified.value) return

  let reached = false
  const feedbackDistance = props.navFeedback?.distance_remaining
  if (typeof feedbackDistance === 'number' && Number.isFinite(feedbackDistance) && feedbackDistance <= 0.10) {
    reached = true
  }

  if (!reached && robotPose.value) {
    const dx = robotPose.value.x - goalPoint.value.x
    const dy = robotPose.value.y - goalPoint.value.y
    const dist = Math.sqrt(dx * dx + dy * dy)
    if (dist <= 0.10) reached = true
  }

  if (reached) {
    singleGoalReachedNotified.value = true
    goalPoint.value = null
    requestDraw()
    arriveMsg.value = '已到达导航点'
    if (arriveTimer) clearTimeout(arriveTimer)
    arriveTimer = setTimeout(() => {
      arriveMsg.value = ''
      arriveTimer = null
    }, 2500)
  }
}, { deep: true })

watch(() => [props.isNavigating, props.multiPointMode], ([navigating, multi]) => {
  if (!navigating || multi) {
    singleGoalReachedNotified.value = false
  }
})

onMounted(() => {
  if (props.mapData) updateOffscreenCanvas(props.mapData)
})

onUnmounted(() => {
  if (drawFrame !== null) cancelAnimationFrame(drawFrame)
  if (arriveTimer) clearTimeout(arriveTimer)
})

defineExpose({
  resetView,
  selectViewMode,
  clearGoal: () => { goalPoint.value = null; navPathPoints.value = []; draw() },
  clearPose: () => { poseAnchor.value = null; poseDrag.value = null; draw() }
})

</script>

<style scoped>
.map-header {
  min-height: 56px;
  padding: 0 16px;
  flex-wrap: wrap;
  gap: 6px;
}
.map-title {
  display: flex;
  align-items: center;
  gap: 9px;
}
.map-title > svg { color: var(--accent-primary); }
.map-title > div { display: flex; flex-direction: column; gap: 3px; }
.map-title span {
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 0.54rem;
  font-weight: 500;
  letter-spacing: 0.12em;
}
.map-title strong { color: var(--text-primary); font-size: 0.78rem; font-weight: 600; }
.header-right { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; }
.map-view-switch {
  display: inline-flex;
  padding: 2px;
  gap: 2px;
  border: 1px solid var(--border-color);
  border-radius: 7px;
  background: var(--bg-soft);
}

.map-view-switch button {
  min-height: 23px;
  padding: 0 7px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-secondary);
  font-size: var(--text-xs);
  cursor: pointer;
}

.map-view-switch button[aria-pressed="true"] {
  background: var(--bg-elevated);
  color: var(--accent-primary);
}

.map-view-switch button:disabled { opacity: 0.5; cursor: not-allowed; }
.map-live {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-right: 3px;
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 0.56rem;
  letter-spacing: 0.06em;
}
.map-live i { width: 5px; height: 5px; border-radius: 50%; background: var(--text-muted); }
.map-live.active { color: var(--success); }
.map-live.active i { background: var(--success); box-shadow: 0 0 0 3px rgba(52, 211, 153, 0.08); }
.btn-mini {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 28px;
  padding: 0 9px;
  border: 1px solid var(--border-color);
  border-radius: 7px;
  color: var(--text-secondary);
  background: var(--bg-soft);
  font-size: 0.65rem;
  cursor: pointer;
  transition: var(--transition);
}
.btn-mini:hover:not(:disabled) { border-color: var(--border-strong); color: var(--text-primary); background: rgba(148, 163, 184, 0.1); }
.btn-mini:disabled { opacity: 0.5; cursor: not-allowed; }
.btn-mini-save { border-color: rgba(52, 211, 153, 0.22); color: var(--success); background: rgba(52, 211, 153, 0.06); }
.btn-mini-save:hover:not(:disabled) { background: rgba(52, 211, 153, 0.12); }
.btn-mini-pose { border-color: rgba(251, 191, 36, 0.22); color: var(--warning); background: rgba(251, 191, 36, 0.06); }
.btn-mini-pose.active { border-color: rgba(251, 191, 36, 0.5); background: rgba(251, 191, 36, 0.12); }
.nav-status-mini { color: var(--success); font-size: 0.65rem; }
.map-card :deep(.card-body) {
  flex: 1;
  min-height: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  position: relative;
}
.map-card--compact {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}
.map-card--compact .map-header {
  position: absolute;
  top: 6px;
  right: 6px;
  z-index: 1;
  min-height: 0;
  padding: 0;
}
.map-card--compact .map-view-switch { background: var(--bg-card); }
.map-card--compact .map-canvas-container,
.map-card--compact .map-placeholder { background: transparent; }
.map-card--compact .map-placeholder { padding: 8px; }
.map-card--compact .placeholder-icon { display: none; }
.map-placeholder {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 0;
  padding: 30px;
  text-align: center;
  background:
    linear-gradient(rgba(148, 163, 184, 0.025) 1px, transparent 1px),
    linear-gradient(90deg, rgba(148, 163, 184, 0.025) 1px, transparent 1px),
    #080f1b;
  background-size: 32px 32px;
}
.placeholder-icon {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  margin-bottom: 18px;
  border: 1px solid rgba(34, 211, 238, 0.16);
  border-radius: 18px;
  color: var(--accent-primary);
  background: rgba(34, 211, 238, 0.04);
}
.map-placeholder strong { margin-bottom: 9px; color: var(--text-secondary); font-size: 0.88rem; font-weight: 550; }
.map-placeholder p { max-width: 390px; color: var(--text-muted); font-size: 0.7rem; line-height: 1.8; }
.placeholder-badge {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 18px;
  padding: 5px 9px;
  border: 1px solid var(--border-color);
  border-radius: 20px;
  color: var(--text-muted);
  font-size: 0.6rem;
}
.placeholder-badge i { width: 5px; height: 5px; border-radius: 50%; background: var(--text-muted); }
.placeholder-badge i.active { background: var(--success); }
.map-canvas-container {
  width: 100%;
  flex: 1;
  min-height: 0;
  position: relative;
  overflow: hidden;
  background: var(--bg-primary);
  cursor: grab;
}
.map-canvas-container:active {
  cursor: grabbing;
}
canvas {
  display: block;
}

.map-info {
  position: absolute;
  top: 12px;
  left: 12px;
  background: rgba(0, 0, 0, 0.6);
  padding: 4px 10px;
  border-radius: var(--radius-sm);
  font-family: var(--font-mono);
  font-size: 0.7rem;
  color: var(--text-secondary);
  pointer-events: none;
}
.map-overlay-hint {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  padding: 6px 14px;
  border-radius: 20px;
  font-size: 0.8rem;
  font-weight: 500;
  pointer-events: none;
  animation: fadein-down 0.3s ease;
  backdrop-filter: blur(4px);
}
.hint-goal {
  color: #a78bfa;
  background: rgba(99, 102, 241, 0.25);
  border: 1px solid rgba(99, 102, 241, 0.4);
}
.hint-pose {
  color: #fbbf24;
  background: rgba(251, 191, 36, 0.25);
  border: 1px solid rgba(251, 191, 36, 0.4);
}

.map-overlay-feedback {
  position: absolute;
  top: 56px;
  right: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 150px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid rgba(99, 102, 241, 0.35);
  background: rgba(15, 23, 42, 0.8);
  backdrop-filter: blur(4px);
  z-index: 5;
}

.feedback-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.fb-label {
  font-size: 0.72rem;
  color: var(--text-secondary);
}

.fb-value {
  font-size: 0.78rem;
  font-family: var(--font-mono);
  color: #e2e8f0;
}

.fb-waiting {
  font-size: 0.72rem;
  color: #94a3b8;
  text-align: right;
}
@keyframes fadein-down {
  from { opacity: 0; transform: translate(-50%, -10px); }
  to   { opacity: 1; transform: translate(-50%, 0); }
}

/* 保存提示 */
.save-toast {
  position: absolute;
  bottom: 12px;
  left: 50%;
  transform: translateX(-50%);
  padding: 7px 18px;
  border-radius: 20px;
  font-size: 13px;
  font-weight: 500;
  pointer-events: none;
  animation: fadein 0.2s ease;
  white-space: nowrap;
  z-index: 10;
}
.save-toast-ok  { background: rgba(16,185,129,0.85); color: #fff; }
.save-toast-err { background: rgba(239,68,68,0.85);  color: #fff; }
@keyframes fadein { from { opacity:0; transform:translateX(-50%) translateY(6px); } to { opacity:1; transform:translateX(-50%) translateY(0); } }

/* Modal */
.modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0,0,0,0.6);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  backdrop-filter: blur(4px);
}
.modal-box {
  background: #1e2130;
  border: 1px solid rgba(255,255,255,0.1);
  border-radius: 14px;
  padding: 28px 32px;
  min-width: 340px;
  box-shadow: 0 20px 60px rgba(0,0,0,0.5);
  animation: modal-in 0.18s ease;
}
@keyframes modal-in {
  from { transform: scale(0.92); opacity: 0; }
  to   { transform: scale(1);    opacity: 1; }
}
.modal-title { font-size: 1.1rem; font-weight: 700; color: #e2e8f0; margin: 0 0 8px; }
.modal-desc  { font-size: 0.85rem; color: #9ca3af; margin: 0 0 14px; }
.modal-input {
  width: 100%; box-sizing: border-box;
  background: rgba(255,255,255,0.07);
  border: 1px solid rgba(255,255,255,0.15);
  border-radius: 8px; padding: 10px 12px;
  color: #e2e8f0; font-size: 0.95rem; outline: none;
  transition: border-color 0.2s;
}
.modal-input:focus { border-color: #6366f1; }
.modal-actions { display: flex; gap: 10px; margin-top: 16px; justify-content: flex-end; }
.btn-modal-cancel {
  background: rgba(255,255,255,0.08);
  border: 1px solid rgba(255,255,255,0.15);
  color: #9ca3af; padding: 8px 18px;
  border-radius: 8px; cursor: pointer; font-size: 0.9rem;
  transition: all 0.2s;
}
.btn-modal-cancel:hover { background: rgba(255,255,255,0.15); }
.btn-modal-confirm {
  background: linear-gradient(135deg, #4f46e5, #6366f1);
  border: none; color: #fff; padding: 8px 20px;
  border-radius: 8px; cursor: pointer;
  font-size: 0.9rem; font-weight: 600;
  transition: all 0.2s;
}
.btn-modal-confirm:hover:not(:disabled) { background: linear-gradient(135deg, #6366f1, #818cf8); }
.btn-modal-confirm:disabled { opacity: 0.4; cursor: not-allowed; }
</style>
