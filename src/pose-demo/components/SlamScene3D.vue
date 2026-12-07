<template>
  <div class="card scene3d-card">
    <div class="card-header scene3d-header">
      <div class="scene3d-title">
        <UiIcon name="layers" :size="18" />
        <div>
          <span>3D SLAM / POINTCLOUD</span>
          <strong>三维点云与导航场景</strong>
        </div>
      </div>

      <div class="scene3d-controls">
        <slot name="source-control" />
        <span class="pts-badge" :class="{ active: pointCount > 0 || mapPointCount > 0 || savedPointCount > 0 }">{{ cloudStatus }}</span>
        <button
          type="button"
          class="btn-mini"
          :class="{ active: followRobot }"
          :aria-pressed="followRobot"
          :disabled="localPosePicking && posePicking"
          :title="usesMapPose ? '近距离跟随机器狗' : '视角跟随机器狗移动'"
          @click="followRobot = !followRobot"
        >
          跟随
        </button>
        <button
          type="button"
          class="btn-mini"
          :class="{ active: topView }"
          :aria-pressed="topView"
          :disabled="localPoseSelection"
          :title="localPosePicking ? '俯视时右键拖动平移，左键拖动旋转' : '沿 Z 轴垂直俯视，拖动平移、滚轮缩放'"
          @click="setTopView"
        >Z 轴俯视</button>
        <button v-if="manualActions" type="button" class="btn-mini" @click="clearGlobalMap" title="清空累积 3D 点云地图">清空地图</button>
        <button type="button" class="btn-mini" @click="resetCamera">重置 3D</button>
        <button
          v-if="manualActions && isNavigating"
          type="button"
          class="btn-mini btn-pose"
          :class="{ active: isSettingPose }"
          @click="emit('update:isSettingPose', !isSettingPose)"
        >
          <UiIcon name="crosshair" :size="13" />初始定位
        </button>
      </div>
    </div>

    <div class="scene3d-body">
      <div
        ref="stageRef"
        class="scene3d-stage"
        :style="{ cursor: posePicking ? 'crosshair' : 'grab', '--scene-footer-inset': `${overlayBottomInset}px` }"
        @pointerdown="onStagePointerDown"
        @pointermove="onStagePointerMove"
        @pointerup="onStagePointerUp"
        @pointercancel="cancelStageDrag"
        @lostpointercapture="cancelStageDrag"
        @contextmenu="onStageContextMenu"
        @wheel="onStageWheel"
        @pointerleave="hoverWorld = null"
        @dblclick="onStageDblClick"
        @keydown.esc="onStageEscape"
      >
        <div v-if="$slots['stage-overlay']" class="scene3d-overlay">
          <div
            ref="stageOverlayRef"
            class="scene3d-overlay-content"
            @pointerdown.stop
            @pointermove.stop
            @pointerup.stop
            @pointercancel.stop
            @click.stop
            @dblclick.stop
            @wheel.stop
          >
            <slot name="stage-overlay" :width="stageSize.width" :height="stageSize.height" :bottom-inset="overlayBottomInset"></slot>
          </div>
        </div>

        <div v-if="$slots['person-details'] && personTargets.length" v-show="!(localPosePicking && posePicking)"
          class="scene3d-person-targets">
          <button
            v-for="target in personTargets"
            :key="target.id"
            type="button"
            class="scene3d-person-target"
            :aria-label="`查看${target.label}的证据，人员 ${target.personCount}，RFID 标签数 ${target.rfidCount}`"
            :aria-expanded="selectedPersonId === target.id"
            :aria-controls="selectedPersonId === target.id ? personDetailsId : undefined"
            :style="{ left: `${target.left}px`, top: `${target.top}px`, width: `${target.width}px`, height: `${target.height}px` }"
            @pointerdown.stop="startPersonPress"
            @pointermove.stop="movePersonPress"
            @pointerup.stop="endPersonPress"
            @pointercancel.stop="cancelPersonPress"
            @click.stop="openPersonDetails(target, $event)"
            @dblclick.stop
            @wheel.stop
          ></button>
        </div>

        <div v-if="$slots['person-details'] && selectedPerson && selectedPersonTarget" v-show="!(localPosePicking && posePicking)"
          class="scene3d-person-details">
          <div
            :id="personDetailsId"
            ref="personDetailsRef"
            class="scene3d-person-panel"
            role="dialog"
            aria-label="人员证据详情"
            tabindex="-1"
            @pointerdown.stop
            @pointermove.stop
            @pointerup.stop
            @pointercancel.stop
            @click.stop
            @dblclick.stop
            @wheel.stop
          >
            <slot name="person-details" :person="selectedPerson" :close="dismissPersonDetails"></slot>
          </div>
        </div>

        <div v-if="webglUnavailable" class="scene3d-offline-banner" role="status">
          当前浏览器无法渲染 WebGL，仍可查看二维栅格地图。
        </div>
        <div v-else-if="!connected && !usesMapPose" class="scene3d-offline-banner">
          离线预览模式 · 连接机器狗或启动 Isaac 仿真后实时渲染 3D 点云与机器狗姿态
        </div>

        <div v-if="posePicking" class="scene3d-hint pose">
          {{ localPosePicking ? '在地图上按下选择位置，拖动设定朝向' : '在地面按住拖动箭头方向，松开后下发 3D 初始定位 (/initialpose)' }}
          <span v-if="localPoseSelection"> · 滚轮缩放 · 右键拖动平移</span>
          <span v-if="temporaryOccupancy"> · 已临时显示 2D 地图</span>
        </div>
        <div v-else-if="manualActions && (isNavigating || isLocalizing || multiPointMode)" class="scene3d-hint goal">
          {{ multiPointMode ? '拖动旋转 · 单击地面连续添加 3D 航点' : '拖动旋转 · 单击地面设定 3D 导航目标' }}
        </div>

        <div v-if="inspectionRoute?.points?.length && localLayers.path && !webglUnavailable" class="inspection-route-legend" aria-label="巡检路线图例">
          <span><i class="route-pending"></i>待巡检</span>
          <span><i class="route-visited"></i>已走过</span>
          <span><i class="route-point"></i>任务点</span>
        </div>

        <div ref="stageFooterRef" class="scene3d-footer">
          <div class="scene3d-layer-bar">
            <label v-for="item in layerList" :key="item.key" class="layer-pill">
              <input v-if="item.key === 'map'" type="checkbox" :checked="showOccupancy" :disabled="temporaryOccupancy"
                @change="preferredOccupancy = $event.target.checked">
              <input v-else v-model="localLayers[item.key]" type="checkbox">
              <span>{{ item.label }}</span>
            </label>
            <label v-if="enablePersonLayer" class="layer-pill">
              <input v-model="localLayers.people" type="checkbox">
              <span>人员标记</span>
            </label>
          </div>
          <slot name="stage-coordinates" :cursor="hoverWorld">
            <div v-if="hoverWorld" class="scene3d-coords">
              X {{ hoverWorld.x.toFixed(2) }} m · Y {{ hoverWorld.y.toFixed(2) }} m
            </div>
          </slot>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, useId, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { pointCloudColorStops } from '../../workbench/map/mapAppearance.js'
import { useAppearance } from '../composables/useAppearance.js'
import { createInspectionRoute3D } from './inspectionRoute3D.js'
import { createPersonMarkers3D } from './personMarker3D.js'
import { paintOccupancyRaster } from './occupancyRaster.js'
import UiIcon from './UiIcon.vue'

const props = defineProps({
  connected: { type: Boolean, default: false },
  mapData: { type: Object, default: null },
  scanData: { type: Object, default: null },
  tfData: { type: Object, default: null },
  odomData: { type: Object, default: null },
  poseSource: { type: String, default: 'ros', validator: (value) => value === 'ros' || value === 'map' },
  mapPose: { type: Object, default: null },
  planData: { type: Object, default: null },
  inspectionRoute: { type: Object, default: null },
  people: { type: Array, default: () => [] },
  enablePersonLayer: { type: Boolean, default: false },
  pointCloudData: { type: Object, default: null },
  registeredCloudData: { type: Object, default: null },
  fastlioPathData: { type: Object, default: null },
  localizationData: { type: Object, default: null },
  localizationPathData: { type: Object, default: null },
  globalMapData: { type: Object, default: null },
  historicalPreview: { type: Boolean, default: false },
  appearance: { type: String, default: null },
  cloudStyle: { type: String, default: 'pose-demo' },
  savedCloudPhase: { type: String, default: 'idle' },
  layers: { type: Object, default: () => ({}) },
  isMapping: { type: Boolean, default: false },
  isLocalizing: { type: Boolean, default: false },
  isNavigating: { type: Boolean, default: false },
  isSettingPose: { type: Boolean, default: false },
  manualActions: { type: Boolean, default: true },
  localPosePicking: Boolean,
  draftPose: Object,
  planVisible: { type: Boolean, default: undefined },
  multiPointMode: { type: Boolean, default: false },
  waypoints: { type: Array, default: () => [] },
  activeWaypoint: { type: Object, default: null }
})

const emit = defineEmits([
  'update:isSettingPose',
  'update:planVisible',
  'goal-set',
  'waypoint-add',
  'initial-pose-set'
])
const usesMapPose = computed(() => props.poseSource === 'map' || props.mapPose !== null)
const posePicking = computed(() => props.isSettingPose && (props.manualActions || props.localPosePicking))
const localPoseSelection = computed(() => props.localPosePicking && posePicking.value)

const stageRef = ref(null)
const stageSize = shallowRef({ width: 0, height: 0 })
const stageOverlayRef = ref(null)
const stageFooterRef = ref(null)
const overlayBottomInset = ref(0)
const personDetailsRef = ref(null)
const personDetailsId = useId()
const personTargets = shallowRef([])
const selectedPersonId = ref(null)
const selectedPerson = computed(() => selectedPersonId.value === null ? null
  : props.people?.find((person, index) => (person?.id ?? index) === selectedPersonId.value))
const selectedPersonTarget = computed(() => personTargets.value.find(target => target.id === selectedPersonId.value))
const webglUnavailable = ref(false)
const followRobot = ref(false)
const topView = ref(false)
const pointCount = ref(0)
const mapPointCount = ref(0)
const savedPointCount = ref(0)
const hoverWorld = ref(null)
const { resolvedTheme: inheritedTheme } = useAppearance()
const resolvedTheme = computed(() => props.appearance ?? inheritedTheme.value)
const scenePalettes = {
  dark: { background: 0x050c16, majorGrid: 0x1e3a5f, minorGrid: 0x0f2238 },
  light: { background: 0xe9f1f8, majorGrid: 0x8cabc8, minorGrid: 0xc6d9eb }
}
const cloudStatus = computed(() => {
  if (props.isMapping && !mapPointCount.value) return '等待建图点云（10 cm）'
  if (props.historicalPreview && !props.isMapping) {
    if (savedPointCount.value) return `历史点云 10 cm · ${savedPointCount.value.toLocaleString()} 点`
    if (props.savedCloudPhase === 'loading') return '正在读取历史点云'
    if (props.savedCloudPhase === 'empty') return '该地图暂无历史点云'
    if (props.savedCloudPhase === 'error') return '历史点云读取失败'
  }
  if (mapPointCount.value) return `建图点云 10 cm · ${mapPointCount.value.toLocaleString()} 点`
  return pointCount.value ? `${pointCount.value} 点` : '等待点云'
})

const VOXEL_SIZE = 0.1
const MAX_MAP_POINTS = 200000
const voxelKeys = new Set()
const mapPositions = new Float32Array(MAX_MAP_POINTS * 3)
const mapColors = new Float32Array(MAX_MAP_POINTS * 3)
const MAX_TRAIL_POINTS = 2000
const trailPositions = new Float32Array(MAX_TRAIL_POINTS * 3)
let trailCount = 0
let hasValidRegisteredMap = false
let hasCameraInitAnchor = false
let pendingRegisteredCloud = null
const cameraInitPos = new THREE.Vector3()
const cameraInitQuat = new THREE.Quaternion()

const localLayers = reactive({
  grid: true,
  map: !usesMapPose.value,
  pointcloud: true,
  registered: true,
  scan: false,
  robot: true,
  path: true,
  people: true,
  goal: true
})
const preferredOccupancy = computed({
  get: () => props.planVisible ?? localLayers.map,
  set: (value) => {
    if (props.planVisible === undefined) localLayers.map = value
    else emit('update:planVisible', value)
  },
})
const temporaryOccupancy = computed(() => props.localPosePicking && posePicking.value && !preferredOccupancy.value && Boolean(props.mapData?.info))
const showOccupancy = computed(() => preferredOccupancy.value || temporaryOccupancy.value)

const layerList = [
  { key: 'grid', label: '网格' },
  { key: 'map', label: '2D地图' },
  { key: 'pointcloud', label: '实时扫描' },
  { key: 'registered', label: 'SLAM地图' },
  { key: 'path', label: '轨迹/规划' },
  { key: 'robot', label: '机器狗' }
]

let scene = null
let camera = null
let renderer = null
let controls = null
let pendingCloudFit = false
let viewportWidth = 1
let viewportHeight = 1
let topHalfHeight = 7
let animFrameId = null
let resizeObserver = null

let gridHelper = null
let originAxes = null
let mapMesh = null
let mapTexture = null
let liveCloudPoints = null
let regCloudPoints = null
let savedMapPoints = null
let scanPoints = null
let robotGroup = null
let robotBeacon = null
let planLine = null
let inspectionRouteOverlay = null
let personMarkers = null
let trajLine = null
let waypointGroup = null
let poseArrow = null
let localPoseMarker = null

const raycaster = new THREE.Raycaster()
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0)
const tfTree = Object.create(null)

let poseDrag = null
let viewDrag = null
let orbitDrag = null
let pointerDownPosition = null
let personPress = null
let personTrigger = null
let lastGoalClickTime = 0
let lastRobotPos = new THREE.Vector3()
let hasRobotPos = false
const singleGoal = ref(null)

function composeTransform(a, b) {
  const pa = new THREE.Vector3(a.translation.x, a.translation.y, a.translation.z || 0)
  const qa = new THREE.Quaternion(a.rotation.x, a.rotation.y, a.rotation.z, a.rotation.w)
  const pb = new THREE.Vector3(b.translation.x, b.translation.y, b.translation.z || 0)
  const qb = new THREE.Quaternion(b.rotation.x, b.rotation.y, b.rotation.z, b.rotation.w)

  const pos = pb.clone().applyQuaternion(qa).add(pa)
  const quat = qa.clone().multiply(qb)
  return {
    translation: { x: pos.x, y: pos.y, z: pos.z },
    rotation: { x: quat.x, y: quat.y, z: quat.z, w: quat.w }
  }
}

function invertTransform(tf) {
  const q = new THREE.Quaternion(tf.rotation.x, tf.rotation.y, tf.rotation.z, tf.rotation.w).invert()
  const p = new THREE.Vector3(tf.translation.x, tf.translation.y, tf.translation.z || 0).negate().applyQuaternion(q)
  return {
    translation: { x: p.x, y: p.y, z: p.z },
    rotation: { x: q.x, y: q.y, z: q.z, w: q.w }
  }
}

function tryAnchorCameraInit() {
  if (hasCameraInitAnchor) return true
  const mapToBody = lookupTf('map', 'base_link') || lookupTf('odom', 'base_link')
  if (!mapToBody) return false

  let camToBody = lookupTf('camera_init', 'body')
  if (!camToBody && props.odomData?.pose?.pose && (props.odomData?.header?.frame_id || '').includes('camera_init')) {
    const p = props.odomData.pose.pose.position
    const o = props.odomData.pose.pose.orientation
    camToBody = {
      translation: { x: p.x, y: p.y, z: p.z || 0 },
      rotation: { x: o.x, y: o.y, z: o.z, w: o.w }
    }
  }
  if (!camToBody) return false

  const mapToCam = composeTransform(mapToBody, invertTransform(camToBody))
  cameraInitPos.set(mapToCam.translation.x, mapToCam.translation.y, 0)
  const q = mapToCam.rotation
  const yaw = Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z))
  cameraInitQuat.setFromAxisAngle(new THREE.Vector3(0, 0, 1), yaw)
  hasCameraInitAnchor = true
  return true
}

function lookupTf(fromFrame, toFrame) {
  if (!fromFrame || !toFrame) return null
  if (fromFrame === toFrame) {
    return { translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } }
  }
  const direct = tfTree[`${fromFrame}|${toFrame}`]
  if (direct) return direct

  // BFS up to depth 4 for chains like map -> odom -> base_link -> base_scan
  const queue = [{ frame: fromFrame, tf: { translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } }]
  const visited = new Set([fromFrame])
  while (queue.length > 0) {
    const current = queue.shift()
    for (const key in tfTree) {
      const [parent, child] = key.split('|')
      if (parent !== current.frame || visited.has(child)) continue
      const composed = composeTransform(current.tf, tfTree[key])
      if (child === toFrame) return composed
      visited.add(child)
      queue.push({ frame: child, tf: composed })
    }
  }
  return null
}

function resolveFrameInMap(frameId) {
  const clean = (frameId || 'map').replace(/^\/+/, '')
  return (
    lookupTf('map', clean) ||
    lookupTf('camera_init', clean) ||
    lookupTf('odom', clean)
  )
}

function heightColorRGB(z) {
  // Smooth cyber gradient: -0.2m (cyan) -> 0.6m (emerald) -> 1.4m (amber) -> 2.4m (coral)
  const t = Math.max(0, Math.min(1, (z + 0.2) / 2.6))
  if (t < 0.33) {
    const k = t / 0.33
    return [0.13 + k * 0.08, 0.82 - k * 0.02, 0.93 - k * 0.33]
  }
  if (t < 0.66) {
    const k = (t - 0.33) / 0.33
    return [0.21 + k * 0.77, 0.80 - k * 0.05, 0.60 - k * 0.45]
  }
  const k = (t - 0.66) / 0.34
  return [0.98, 0.75 - k * 0.32, 0.15 + k * 0.35]
}

function createRobotModel() {
  const group = new THREE.Group()

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    metalness: 0.45,
    roughness: 0.35
  })
  const accentMat = new THREE.MeshStandardMaterial({
    color: usesMapPose.value ? 0xffa45c : 0x22d3ee,
    emissive: usesMapPose.value ? 0xb84910 : 0x0891b2,
    emissiveIntensity: 0.45,
    metalness: 0.3,
    roughness: 0.3
  })
  const legMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    metalness: 0.4,
    roughness: 0.5
  })

  // Torso
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.24, 0.14), bodyMat)
  torso.position.z = 0.28
  group.add(torso)

  // Top accent plate
  const topPlate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.18, 0.02), accentMat)
  topPlate.position.set(0, 0, 0.36)
  group.add(topPlate)

  // Head / front sensor
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.16, 0.11), accentMat)
  head.position.set(0.30, 0, 0.30)
  group.add(head)

  // Top LiDAR puck
  const lidar = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.06, 18), accentMat)
  lidar.rotation.x = Math.PI / 2
  lidar.position.set(0.15, 0, 0.40)
  group.add(lidar)

  // 4 legs
  const legOffsets = [
    [0.20, 0.13],
    [0.20, -0.13],
    [-0.20, 0.13],
    [-0.20, -0.13]
  ]
  for (const [lx, ly] of legOffsets) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.02, 0.26, 8), legMat)
    leg.rotation.x = Math.PI / 2
    leg.position.set(lx, ly, 0.14)
    group.add(leg)
  }

  const localAxes = new THREE.AxesHelper(0.55)
  localAxes.position.z = 0.02
  group.add(localAxes)

  return group
}

function createRobotBeacon(height) {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  ctx.beginPath()
  ctx.arc(32, 32, 23, 0, 2 * Math.PI)
  ctx.fillStyle = 'rgba(8, 47, 73, 0.54)'
  ctx.fill()
  ctx.lineWidth = 4
  ctx.strokeStyle = '#67e8f9'
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(32, 32, 7, 0, 2 * Math.PI)
  ctx.fillStyle = '#ecfeff'
  ctx.fill()

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const beacon = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texture, sizeAttenuation: false, depthTest: false, depthWrite: false, fog: false
  }))
  beacon.position.z = 0.82
  beacon.renderOrder = 8
  robotBeacon = beacon
  resizeRobotBeacon(height)
  return beacon
}

function resizeRobotBeacon(height) {
  const viewHeight = camera.isOrthographicCamera
    ? (camera.top - camera.bottom) / camera.zoom
    : 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
  const size = viewHeight * 24 / Math.max(height, 1)
  robotBeacon.scale.set(size, size, 1)
}

function createLocalPoseMarker() {
  const image = document.createElement('canvas')
  image.width = 160
  image.height = 96
  const context = image.getContext('2d')
  if (!context) return null

  context.beginPath()
  context.moveTo(138, 48)
  context.lineTo(91, 19)
  context.lineTo(91, 35)
  context.lineTo(43, 35)
  context.lineTo(43, 61)
  context.lineTo(91, 61)
  context.lineTo(91, 77)
  context.closePath()
  context.lineJoin = 'round'
  context.lineWidth = 14
  context.strokeStyle = '#071827'
  context.stroke()
  context.fillStyle = '#74dbef'
  context.fill()
  context.strokeStyle = '#effdff'
  context.lineWidth = 3
  context.stroke()

  context.beginPath()
  context.arc(43, 48, 16, 0, Math.PI * 2)
  context.fillStyle = '#071827'
  context.fill()
  context.strokeStyle = '#effdff'
  context.lineWidth = 4
  context.stroke()
  context.beginPath()
  context.arc(43, 48, 7, 0, Math.PI * 2)
  context.fillStyle = '#74dbef'
  context.fill()

  const texture = new THREE.CanvasTexture(image)
  texture.colorSpace = THREE.SRGBColorSpace
  const geometry = new THREE.PlaneGeometry(1, image.height / image.width)
  geometry.translate((image.width / 2 - 43) / image.width, 0, 0)
  const marker = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    map: texture, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false,
  }))
  marker.visible = false
  marker.renderOrder = 30
  return marker
}

function resizeLocalPoseMarker() {
  if (!localPoseMarker || !camera.isOrthographicCamera) return
  const viewHeight = (camera.top - camera.bottom) / camera.zoom
  localPoseMarker.scale.setScalar(viewHeight * 84 / Math.max(viewportHeight, 1))
}

function updateCameraViewport() {
  const aspect = viewportWidth / viewportHeight
  if (camera.isOrthographicCamera) {
    camera.left = -topHalfHeight * aspect
    camera.right = topHalfHeight * aspect
    camera.top = topHalfHeight
    camera.bottom = -topHalfHeight
  } else {
    camera.aspect = aspect
  }
  camera.updateProjectionMatrix()
  if (robotBeacon) resizeRobotBeacon(viewportHeight)
  resizeLocalPoseMarker()
}

function resizeStage() {
  const stage = stageRef.value
  if (!stage) return
  const { width: cssWidth, height: cssHeight } = stage.getBoundingClientRect()
  if (stageSize.value.width !== cssWidth || stageSize.value.height !== cssHeight) {
    stageSize.value = { width: cssWidth, height: cssHeight }
  }
  const { clientWidth: width, clientHeight: height } = stage
  if (!renderer || !camera || !width || !height) return
  if (viewportWidth !== width || viewportHeight !== height) {
    viewportWidth = width
    viewportHeight = height
    updateCameraViewport()
    renderer.setSize(width, height, false)
  }
  if (pendingCloudFit) fitSavedCloud()
}

function setCameraMode(top) {
  const aspect = viewportWidth / viewportHeight
  controls?.dispose()
  topView.value = top
  camera = top
    ? new THREE.OrthographicCamera(-topHalfHeight * aspect, topHalfHeight * aspect, topHalfHeight, -topHalfHeight, 0.05, 160)
    : new THREE.PerspectiveCamera(52, aspect, 0.05, 160)
  if (top) {
    camera.position.set(0, 0, 14)
  } else {
    camera.up.set(0, 0, 1)
    camera.position.set(-7.5, -7.5, 6.8)
  }

  controls = new OrbitControls(camera, renderer.domElement)
  controls.enabled = !posePicking.value
  controls.enableDamping = true
  controls.dampingFactor = 0.08
  if (top) {
    controls.enableRotate = false
    controls.mouseButtons.LEFT = props.localPosePicking ? null : THREE.MOUSE.PAN
    controls.touches.ONE = THREE.TOUCH.PAN
    controls.minZoom = 0.1
    controls.maxZoom = 24
    controls.addEventListener('change', () => { if (robotBeacon) resizeRobotBeacon(viewportHeight) })
  } else {
    controls.maxPolarAngle = Math.PI * 0.485
    controls.minDistance = 1.5
    controls.maxDistance = 65
    controls.target.set(0, 0, 0.2)
  }
  controls.update()
  updateCameraViewport()
}

function initThree() {
  const container = stageRef.value
  if (!container) return

  scene = new THREE.Scene()
  const palette = scenePalettes[resolvedTheme.value]
  scene.background = new THREE.Color(palette.background)
  scene.fog = new THREE.FogExp2(palette.background, 0.014)

  viewportWidth = stageSize.value.width || 300
  viewportHeight = stageSize.value.height || 260

  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
  } catch {
    webglUnavailable.value = true
    scene = null
    return
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(viewportWidth, viewportHeight, false)
  container.appendChild(renderer.domElement)

  setCameraMode(false)

  // Lights
  scene.add(new THREE.AmbientLight(0xdbeafe, 0.85))
  const dirLight = new THREE.DirectionalLight(0xffffff, 0.9)
  dirLight.position.set(8, -10, 16)
  scene.add(dirLight)

  // Grid on XY plane (Z-up)
  gridHelper = new THREE.GridHelper(40, 40, palette.majorGrid, palette.minorGrid)
  gridHelper.rotation.x = Math.PI / 2
  scene.add(gridHelper)

  originAxes = new THREE.AxesHelper(1.2)
  originAxes.position.z = 0.01
  scene.add(originAxes)

  // Live 3D pointcloud (bright current LiDAR sweep)
  const liveGeom = new THREE.BufferGeometry()
  liveCloudPoints = new THREE.Points(
    liveGeom,
    new THREE.PointsMaterial({ size: 0.085, color: 0x38bdf8, opacity: 0.95, transparent: true, sizeAttenuation: true })
  )
  liveCloudPoints.frustumCulled = false
  scene.add(liveCloudPoints)

  // Persistent accumulated 3D SLAM voxel map
  const regGeom = new THREE.BufferGeometry()
  regGeom.setAttribute('position', new THREE.BufferAttribute(mapPositions, 3))
  regGeom.setAttribute('color', new THREE.BufferAttribute(mapColors, 3))
  regGeom.setDrawRange(0, 0)
  regCloudPoints = new THREE.Points(
    regGeom,
    new THREE.PointsMaterial({ size: 0.095, vertexColors: true, opacity: 0.92, transparent: true, sizeAttenuation: true })
  )
  regCloudPoints.frustumCulled = false
  scene.add(regCloudPoints)

  savedMapPoints = new THREE.Points(
    new THREE.BufferGeometry(),
    props.historicalPreview
      ? new THREE.PointsMaterial({ size: 1.35, vertexColors: true, opacity: 0.88, transparent: true, sizeAttenuation: false })
      : new THREE.PointsMaterial({ size: 0.10, color: 0x94a3b8, opacity: 0.72, transparent: true, sizeAttenuation: true })
  )
  savedMapPoints.frustumCulled = false
  scene.add(savedMapPoints)

  // 2D LaserScan points
  const scanGeom = new THREE.BufferGeometry()
  scanPoints = new THREE.Points(
    scanGeom,
    new THREE.PointsMaterial({ size: 0.075, color: 0xfb7185, sizeAttenuation: true })
  )
  scanPoints.frustumCulled = false
  scene.add(scanPoints)

  // Robot 3D model
  robotGroup = createRobotModel()
  robotGroup.add(createRobotBeacon(viewportHeight))
  robotGroup.visible = false
  scene.add(robotGroup)

  // Plan & Trajectory lines
  planLine = new THREE.Line(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0x34d399 })
  )
  planLine.frustumCulled = false
  scene.add(planLine)

  inspectionRouteOverlay = createInspectionRoute3D()
  scene.add(inspectionRouteOverlay.group)
  personMarkers = createPersonMarkers3D()
  scene.add(personMarkers.group)

  trajLine = new THREE.Line(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0x38bdf8 })
  )
  trajLine.visible = false
  trajLine.frustumCulled = false
  scene.add(trajLine)

  // Waypoints group
  waypointGroup = new THREE.Group()
  scene.add(waypointGroup)

  if (props.localPosePicking) {
    localPoseMarker = createLocalPoseMarker()
    if (localPoseMarker) scene.add(localPoseMarker)
  } else {
    poseArrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 0.08), 1.2, 0xfbbf24, 0.32, 0.2)
    poseArrow.visible = false
    scene.add(poseArrow)
  }

  syncLayerVisibility()

  const animate = () => {
    animFrameId = requestAnimationFrame(animate)
    controls.update()
    inspectionRouteOverlay?.updateLabels(camera, viewportWidth, viewportHeight)
    const targets = personMarkers?.fitToViewport(camera, viewportWidth, viewportHeight, inspectionRouteOverlay?.group, stageObstacleBoxes)
    if (targets) personTargets.value = targets
    renderer.render(scene, camera)
  }
  animate()
}

function syncLayerVisibility() {
  if (!scene) return
  if (gridHelper) gridHelper.visible = localLayers.grid
  if (originAxes) originAxes.visible = localLayers.grid
  if (mapMesh) mapMesh.visible = showOccupancy.value
  if (liveCloudPoints) liveCloudPoints.visible = localLayers.pointcloud
  if (regCloudPoints) regCloudPoints.visible = localLayers.registered && !(props.historicalPreview && savedPointCount.value && !props.isMapping)
  if (savedMapPoints) savedMapPoints.visible = localLayers.registered && !props.isMapping
  if (scanPoints) scanPoints.visible = localLayers.scan
  if (robotGroup) robotGroup.visible = localLayers.robot && hasRobotPos
  if (robotBeacon) robotBeacon.visible = usesMapPose.value && localLayers.robot && hasRobotPos
  if (planLine) planLine.visible = localLayers.path
  if (inspectionRouteOverlay) inspectionRouteOverlay.group.visible = localLayers.path
  if (personMarkers) personMarkers.group.visible = props.enablePersonLayer && localLayers.people
  if (!props.enablePersonLayer || !localLayers.people) {
    if (personTargets.value.length) personTargets.value = []
    closePersonDetails()
  }
  if (trajLine) trajLine.visible = localLayers.path
  if (waypointGroup) waypointGroup.visible = localLayers.goal
}

function updatePersonMarkers() {
  personMarkers?.update(props.enablePersonLayer && props.people ? props.people : [])
  syncLayerVisibility()
}

function stageObstacleBoxes() {
  const stage = stageRef.value
  if (!stage) return []
  const origin = stage.getBoundingClientRect()
  const overlay = stageOverlayRef.value
  const blocks = Array.from(overlay?.querySelectorAll('[data-scene-obstacle]') ?? [])
  const controls = blocks.length ? blocks.map(node => [node.dataset.sceneObstacle, node]) : [['minimap', overlay]]
  return [...controls,
    ['legend', stage.querySelector('.inspection-route-legend')],
    ['layers', stage.querySelector('.scene3d-layer-bar')],
    ['coordinates', stage.querySelector('.scene-coordinates, .scene3d-coords')],
  ].flatMap(([kind, node]) => {
    if (!node?.getClientRects().length) return []
    const rect = node.getBoundingClientRect()
    const left = Math.max(0, rect.left - origin.left)
    const top = Math.max(0, rect.top - origin.top)
    const right = Math.min(origin.width, rect.right - origin.left)
    const bottom = Math.min(origin.height, rect.bottom - origin.top)
    return right > left && bottom > top ? [{ kind, left, top, right, bottom }] : []
  })
}

function boxOverlap(a, b) {
  return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
}

function compactPersonDetails(placement, width, height, controls, footer) {
  const margin = 4
  const lefts = [placement.left, ...controls.map(box => box.right), viewportWidth - width - margin]
  let best = null
  for (const x of lefts) {
    const left = Math.max(margin, Math.min(viewportWidth - width - margin, x))
    const column = controls.filter(box => box.left < left + width && box.right > left)
    for (const top of [margin, ...column.map(box => box.bottom + margin)]) {
      let bottom = viewportHeight - margin
      for (const box of column) {
        if (box.bottom > top) bottom = Math.min(bottom, box.top - margin)
      }
      const available = Math.min(height, bottom - top)
      if (available <= 0) continue
      const aboveFooter = footer && footer.left < left + width && footer.right > left ? footer.top - top - margin : available
      const fittedHeight = aboveFooter >= Math.min(available, 130) ? Math.min(available, aboveFooter) : available
      if (!best || fittedHeight > best.height) best = { left, top, height: fittedHeight }
    }
  }
  return best
}

function positionPersonDetails() {
  const panel = personDetailsRef.value
  const target = selectedPersonTarget.value
  if (!panel || !target) return
  const margin = 8
  const gap = 10
  const width = panel.offsetWidth
  let height = Math.min(panel.scrollHeight, viewportHeight - 2 * margin)
  if (width <= 0 || height <= 0) return

  const center = (target.left + target.right - width) / 2
  const sideY = (target.top + target.bottom - height) / 2
  const positions = [
    [target.right + gap, target.top], [target.left - gap - width, target.top],
    [center, target.bottom + gap], [center, target.top - gap - height],
    [target.right + gap, sideY], [target.left - gap - width, sideY],
  ]
  const obstacles = stageObstacleBoxes()
  const controls = obstacles.filter(box => box.kind === 'minimap' || box.kind === 'camera')
  const footer = obstacles.find(box => box.kind === 'layers')
  for (const box of controls) {
    const x = box.right + gap
    const y = (footer?.top ?? viewportHeight - margin) - height
    positions.push([x, y], [x, target.top], [center, box.bottom + gap])
  }
  const blocksControls = box => controls.some(control => boxOverlap(box, control) > 0)
  let placement
  let leastOverlap = Infinity
  for (const [x, y] of positions) {
    const left = Math.max(margin, Math.min(viewportWidth - width - margin, x))
    const top = Math.max(margin, Math.min(viewportHeight - height - margin, y))
    const box = { left, top, right: left + width, bottom: top + height }
    const area = (blocksControls(box) ? viewportWidth * viewportHeight : 0) + 2 * boxOverlap(box, target) +
      obstacles.reduce((total, obstacle) => total + boxOverlap(box, obstacle), 0)
    if (area < leastOverlap) {
      placement = box
      leastOverlap = area
    }
    if (area === 0) break
  }

  if (blocksControls(placement)) {
    // Keep overlay controls accessible and scroll the evidence card on narrow stages.
    const fitted = compactPersonDetails(placement, width, height, controls, footer)
    if (fitted) {
      placement = fitted
      height = fitted.height
    }
  }
  panel.style.maxHeight = `${height}px`
  panel.style.transform = `translate(${placement.left}px, ${placement.top}px)`
  panel.style.visibility = 'visible'
}

function startPersonPress(event) {
  if (event.button !== 0 || !event.isPrimary) return
  personPress = { id: event.pointerId, node: event.currentTarget, x: event.clientX, y: event.clientY, dragged: false }
  event.currentTarget.setPointerCapture(event.pointerId)
}

function movePersonPress(event) {
  if (personPress?.id === event.pointerId && Math.hypot(event.clientX - personPress.x, event.clientY - personPress.y) > 6) {
    personPress.dragged = true
  }
}

function endPersonPress(event) {
  if (personPress?.id !== event.pointerId) return
  movePersonPress(event)
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) personPress.dragged = true
}

function cancelPersonPress() {
  personPress = null
}

function openPersonDetails(target, event) {
  const trigger = event.currentTarget
  const clicked = event.detail === 0 || (personPress?.node === trigger && !personPress.dragged)
  cancelPersonPress()
  if (!clicked) return
  personTrigger = trigger
  selectedPersonId.value = target.id
  void nextTick(() => {
    if (selectedPersonId.value === target.id) personDetailsRef.value?.focus({ preventScroll: true })
  })
}

function closePersonDetails(restoreFocus = false) {
  if (selectedPersonId.value === null) return
  selectedPersonId.value = null
  if (restoreFocus && personTrigger?.isConnected) personTrigger.focus({ preventScroll: true })
  personTrigger = null
}

function dismissPersonDetails() {
  closePersonDetails(true)
}

function onStageEscape(event) {
  if (selectedPersonId.value === null) return
  event.preventDefault()
  event.stopPropagation()
  dismissPersonDetails()
}

function updateOccupancyMap(mapData) {
  if (!scene) return
  if (mapMesh) {
    scene.remove(mapMesh)
    mapMesh.geometry.dispose()
    mapMesh.material.dispose()
    mapTexture?.dispose()
    mapMesh = null
    mapTexture = null
  }
  if (!mapData?.info || !mapData?.data) return

  const { width, height, resolution, origin } = mapData.info
  if (!width || !height) return

  const canvas = document.createElement('canvas')
  paintOccupancyRaster(canvas, mapData, { showUnknown: false })

  mapTexture = new THREE.CanvasTexture(canvas)
  mapTexture.colorSpace = THREE.SRGBColorSpace
  mapTexture.magFilter = THREE.NearestFilter
  mapTexture.minFilter = THREE.LinearFilter

  const worldW = width * resolution
  const worldH = height * resolution
  const geom = new THREE.PlaneGeometry(worldW, worldH)
  const mat = new THREE.MeshBasicMaterial({
    map: mapTexture,
    transparent: true,
    opacity: 0.86,
    fog: false,
    depthWrite: false,
    side: THREE.DoubleSide
  })
  mapMesh = new THREE.Mesh(geom, mat)
  mapMesh.renderOrder = -1
  const ox = origin?.position?.x || 0
  const oy = origin?.position?.y || 0
  const oz = origin?.position?.z || 0
  const { x = 0, y = 0, z = 0, w = 1 } = origin?.orientation || {}
  const yaw = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)
  mapMesh.rotation.z = yaw
  mapMesh.position.set(ox + (worldW * cos - worldH * sin) / 2, oy + (worldW * sin + worldH * cos) / 2, oz + 0.004)
  mapMesh.visible = showOccupancy.value
  scene.add(mapMesh)
}

function decodeRosbridgeCloud(msg) {
  if (!msg || typeof msg.data !== 'string' || !Array.isArray(msg.fields) || !msg.point_step) {
    return null
  }
  const binary = atob(msg.data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  const view = new DataView(bytes.buffer)
  const xField = msg.fields.find((f) => f.name === 'x')
  const yField = msg.fields.find((f) => f.name === 'y')
  const zField = msg.fields.find((f) => f.name === 'z')
  if (!xField || !yField || !zField) return null

  const littleEndian = !msg.is_bigendian
  const step = msg.point_step
  const total = Math.min(Math.floor(bytes.length / step), 60000)
  const positions = new Float32Array(total * 3)
  let count = 0
  for (let i = 0; i < total; i++) {
    const base = i * step
    const x = xField.datatype === 8 ? view.getFloat64(base + xField.offset, littleEndian) : view.getFloat32(base + xField.offset, littleEndian)
    const y = yField.datatype === 8 ? view.getFloat64(base + yField.offset, littleEndian) : view.getFloat32(base + yField.offset, littleEndian)
    const z = zField.datatype === 8 ? view.getFloat64(base + zField.offset, littleEndian) : view.getFloat32(base + zField.offset, littleEndian)
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue
    positions[count * 3] = x
    positions[count * 3 + 1] = y
    positions[count * 3 + 2] = z
    count += 1
  }
  return { positions: positions.subarray(0, count * 3), count }
}

function clearGlobalMap() {
  voxelKeys.clear()
  mapPointCount.value = 0
  hasValidRegisteredMap = false
  hasCameraInitAnchor = false
  pendingRegisteredCloud = null
  trailCount = 0
  if (regCloudPoints) regCloudPoints.geometry.setDrawRange(0, 0)
  if (trajLine) {
    trajLine.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3))
  }
}

function appendToGlobalMap(positions, count, transform) {
  if (!props.isMapping || !regCloudPoints || count <= 0) return false
  const { translation, rotation } = transform
  const offset = new THREE.Vector3(translation.x, translation.y, translation.z)
  const rotationQuat = new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w)
  const pt = new THREE.Vector3()
  const invVoxel = 1 / VOXEL_SIZE
  let pointIndex = mapPointCount.value
  let hasValidPoints = false

  for (let i = 0; i < count && pointIndex < MAX_MAP_POINTS; i++) {
    pt.set(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2])
    pt.applyQuaternion(rotationQuat).add(offset)

    // Guard against diverged SLAM frames
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y) || !Number.isFinite(pt.z)) continue
    if (Math.abs(pt.x) > 250 || Math.abs(pt.y) > 250 || pt.z < -10 || pt.z > 60) continue
    hasValidPoints = true

    const vx = Math.floor(pt.x * invVoxel)
    const vy = Math.floor(pt.y * invVoxel)
    const vz = Math.floor(pt.z * invVoxel)
    const key = `${vx},${vy},${vz}`
    if (voxelKeys.has(key)) continue
    voxelKeys.add(key)

    const idx = pointIndex * 3
    mapPositions[idx] = pt.x
    mapPositions[idx + 1] = pt.y
    mapPositions[idx + 2] = pt.z

    const [r, g, b] = heightColorRGB(pt.z)
    mapColors[idx] = r
    mapColors[idx + 1] = g
    mapColors[idx + 2] = b

    pointIndex += 1
  }

  if (pointIndex !== mapPointCount.value) {
    mapPointCount.value = pointIndex
    regCloudPoints.geometry.attributes.position.needsUpdate = true
    regCloudPoints.geometry.attributes.color.needsUpdate = true
    regCloudPoints.geometry.setDrawRange(0, pointIndex)
  }
  return hasValidPoints
}

function cloudPositions(cloudMsg) {
  if (!(cloudMsg.positions instanceof Float32Array)) return decodeRosbridgeCloud(cloudMsg)
  const capacity = Math.floor(cloudMsg.positions.length / 3)
  const count = Number.isInteger(cloudMsg.count) ? Math.max(0, Math.min(capacity, cloudMsg.count)) : capacity
  return { positions: cloudMsg.positions.subarray(0, count * 3), count }
}

function mappingTransform(frameId) {
  const transform = lookupTf('map', frameId)
  if (transform) return transform
  const cameraToCloud = lookupTf('camera_init', frameId)
  if (!cameraToCloud || !tryAnchorCameraInit()) return null
  return composeTransform({ translation: cameraInitPos, rotation: cameraInitQuat }, cameraToCloud)
}

function flushRegisteredCloud() {
  if (!pendingRegisteredCloud) return
  const { positions, count, frameId } = pendingRegisteredCloud
  const transform = mappingTransform(frameId)
  if (!transform) return
  pendingRegisteredCloud = null
  if (appendToGlobalMap(positions, count, transform)) hasValidRegisteredMap = true
}

function updateRegisteredCloud(cloudMsg) {
  if (!props.isMapping || !cloudMsg) return
  const cloud = cloudPositions(cloudMsg)
  if (!cloud?.count) return
  const frameId = (cloudMsg.header?.frame_id || 'camera_init').replace(/^\/+/, '')
  pendingRegisteredCloud = { ...cloud, frameId }
  flushRegisteredCloud()
}

function updateLiveCloud(cloudMsg) {
  if (!liveCloudPoints) return
  if (!cloudMsg) {
    liveCloudPoints.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3))
    pointCount.value = 0
    return
  }

  const cloud = cloudPositions(cloudMsg)
  if (!cloud) return
  const { positions, count } = cloud
  const frameId = (cloudMsg.header?.frame_id || 'base_scan').replace(/^\/+/, '')
  const isWorldFrame = frameId === 'map' || frameId === 'camera_init' || frameId === 'odom'
  const tf = isWorldFrame ? null : resolveFrameInMap(frameId)

  const posVec = new THREE.Vector3()
  const quat = new THREE.Quaternion()
  if (tf) {
    posVec.set(tf.translation.x, tf.translation.y, tf.translation.z || 0)
    quat.set(tf.rotation.x, tf.rotation.y, tf.rotation.z, tf.rotation.w)
  } else if (!isWorldFrame && hasRobotPos) {
    posVec.copy(robotGroup.position)
    posVec.z += 0.2
    quat.copy(robotGroup.quaternion)
  }

  pointCount.value = count
  liveCloudPoints.position.copy(posVec)
  liveCloudPoints.quaternion.copy(quat)
  liveCloudPoints.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  liveCloudPoints.geometry.computeBoundingSphere()

  if (props.isMapping && !hasValidRegisteredMap) {
    const transform = mappingTransform(frameId)
    if (transform) appendToGlobalMap(positions, count, transform)
  }
}

function updateGlobalMap(cloudMsg) {
  if (!savedMapPoints) return
  if (!cloudMsg) {
    pendingCloudFit = false
    savedMapPoints.geometry.dispose()
    savedMapPoints.geometry = new THREE.BufferGeometry()
    savedPointCount.value = 0
    if (props.historicalPreview) scene.fog.density = 0.014
    syncLayerVisibility()
    return
  }
  let positions = cloudMsg.positions
  if (!(positions instanceof Float32Array)) {
    const decoded = decodeRosbridgeCloud(cloudMsg)
    positions = decoded?.positions
  }
  if (!(positions instanceof Float32Array) || !positions.length) return
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  savedMapPoints.geometry.dispose()
  savedMapPoints.geometry = geometry
  savedPointCount.value = positions.length / 3
  if (props.historicalPreview) {
    colorSavedCloud()
    scene.fog.density = 0.0015
  }
  if (props.historicalPreview || usesMapPose.value) {
    followRobot.value = false
    fitSavedCloud()
  }
  syncLayerVisibility()
}

function colorSavedCloud() {
  const geometry = savedMapPoints?.geometry
  const positions = geometry?.getAttribute('position')
  if (!positions || !geometry.boundingBox) return
  const [low, middle, high] = pointCloudColorStops(resolvedTheme.value, props.cloudStyle).map(stop => new THREE.Color(stop))
  const color = new THREE.Color()
  const base = geometry.boundingBox.min.z
  const delta = Math.max(0.1, geometry.boundingBox.max.z - base)
  const existingColors = geometry.getAttribute('color')
  const colors = existingColors?.array || new Float32Array(positions.count * 3)
  for (let i = 0; i < positions.count; i++) {
    const t = (positions.getZ(i) - base) / delta
    if (t < 0.5) color.lerpColors(low, middle, t * 2)
    else color.lerpColors(middle, high, (t - 0.5) * 2)
    color.toArray(colors, i * 3)
  }
  if (existingColors) existingColors.needsUpdate = true
  else geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
}

watch(resolvedTheme, (theme) => {
  if (!scene) return
  const palette = scenePalettes[theme]
  scene.background.setHex(palette.background)
  scene.fog.color.setHex(palette.background)
  if (gridHelper) {
    const grid = new THREE.GridHelper(40, 40, palette.majorGrid, palette.minorGrid)
    gridHelper.geometry.dispose()
    gridHelper.geometry = grid.geometry
    grid.material.dispose()
  }
})
watch([resolvedTheme, () => props.cloudStyle], () => {
  if (props.historicalPreview) colorSavedCloud()
})

function fitTopView(target, halfHeight, highestZ = target.z) {
  topHalfHeight = halfHeight
  camera.zoom = 1
  const upperZ = Math.max(highestZ, mapMesh?.position.z ?? highestZ)
  const height = Math.max(14, upperZ - target.z + 10)
  camera.far = Math.max(160, height * 3)
  camera.position.copy(target)
  camera.position.z += height
  controls.target.copy(target)
  controls.update()
  updateCameraViewport()
}

function fitSavedCloud() {
  const sphere = savedMapPoints?.geometry.boundingSphere
  if ((!props.historicalPreview && !usesMapPose.value) || props.isMapping || !sphere || !camera || !controls) return false
  if (!stageRef.value?.clientWidth || !stageRef.value.clientHeight) {
    pendingCloudFit = true
    return true
  }
  pendingCloudFit = false
  if (topView.value) {
    const bounds = savedMapPoints.geometry.boundingBox
    const size = bounds.getSize(new THREE.Vector3())
    const aspect = viewportWidth / viewportHeight
    fitTopView(sphere.center, Math.max(2, Math.max(size.y, size.x / aspect) * 0.55), bounds.max.z)
    return true
  }
  const verticalHalfFov = THREE.MathUtils.degToRad(camera.fov / 2)
  const horizontalHalfFov = Math.atan(Math.tan(verticalHalfFov) * camera.aspect)
  const fitDistance = Math.max(4, sphere.radius / Math.sin(Math.min(verticalHalfFov, horizontalHalfFov)) * 1.06)
  const direction = new THREE.Vector3(-0.56, -0.72, 0.85).normalize()
  controls.maxDistance = Math.max(65, fitDistance * 2.5)
  camera.far = Math.max(160, controls.maxDistance + sphere.radius * 2)
  camera.updateProjectionMatrix()
  controls.target.copy(sphere.center)
  camera.position.copy(sphere.center).addScaledVector(direction, fitDistance)
  controls.update()
  return true
}

function updateLaserScan(scanMsg) {
  if (!scanPoints) return
  if (!scanMsg || !Array.isArray(scanMsg.ranges)) {
    scanPoints.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3))
    return
  }

  const tf = resolveFrameInMap(scanMsg.header?.frame_id || 'base_scan')
  if (tf) {
    scanPoints.position.set(tf.translation.x, tf.translation.y, tf.translation.z || 0)
    scanPoints.quaternion.set(tf.rotation.x, tf.rotation.y, tf.rotation.z, tf.rotation.w)
  } else if (hasRobotPos) {
    scanPoints.position.set(robotGroup.position.x, robotGroup.position.y, robotGroup.position.z + 0.2)
    scanPoints.quaternion.copy(robotGroup.quaternion)
  }

  const ranges = scanMsg.ranges
  const positions = new Float32Array(ranges.length * 3)
  let count = 0
  const rMin = scanMsg.range_min || 0.05
  const rMax = scanMsg.range_max || 20.0
  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i]
    if (!Number.isFinite(r) || r < rMin || r > rMax) continue
    const angle = scanMsg.angle_min + i * scanMsg.angle_increment
    positions[count * 3] = r * Math.cos(angle)
    positions[count * 3 + 1] = r * Math.sin(angle)
    positions[count * 3 + 2] = 0
    count += 1
  }
  scanPoints.geometry.setAttribute('position', new THREE.BufferAttribute(positions.subarray(0, count * 3), 3))
}

function updateRobotPoseFromTfOrOdom() {
  if (!robotGroup) return
  if (usesMapPose.value) {
    const pose = props.mapPose
    if (!pose || ![pose.x, pose.y, pose.z, pose.yaw].every(Number.isFinite)) {
      hasRobotPos = false
      syncLayerVisibility()
      return
    }
    const halfYaw = pose.yaw / 2
    updateRobotPose(new THREE.Vector3(pose.x, pose.y, pose.z), {
      x: 0, y: 0, z: Math.sin(halfYaw), w: Math.cos(halfYaw)
    })
    return
  }
  const tf =
    lookupTf('map', 'base_link') ||
    lookupTf('map', 'base_footprint') ||
    lookupTf('camera_init', 'body') ||
    lookupTf('odom', 'base_link')

  let px = null
  let py = null
  let pz = 0
  let q = null

  if (props.localizationData?.pose?.pose) {
    const pose = props.localizationData.pose.pose
    px = pose.position.x
    py = pose.position.y
    pz = pose.position.z || 0
    q = pose.orientation
  } else if (tf) {
    px = tf.translation.x
    py = tf.translation.y
    pz = tf.translation.z || 0
    q = tf.rotation
  } else if (props.odomData?.pose?.pose) {
    const p = props.odomData.pose.pose.position
    px = p.x
    py = p.y
    pz = p.z || 0
    q = props.odomData.pose.pose.orientation
  }

  if (px === null || py === null) return

  // In Isaac Sim / ROS, base_link Z is already torso height (~0.32m) or 0m on 2D; clamp visually to ground if ~0
  const visualZ = pz > 0.08 ? Math.max(0, pz - 0.28) : 0
  updateRobotPose(new THREE.Vector3(px, py, visualZ), q)
}

function updateRobotPose(nextPos, orientation) {
  if (followRobot.value && camera && controls) {
    if (hasRobotPos) {
      const delta = nextPos.clone().sub(lastRobotPos)
      camera.position.add(delta)
      controls.target.add(delta)
    } else if (usesMapPose.value) {
      camera.position.add(nextPos.clone().sub(controls.target))
      controls.target.copy(nextPos)
    }
  }

  robotGroup.position.copy(nextPos)
  if (orientation) robotGroup.quaternion.set(orientation.x, orientation.y, orientation.z, orientation.w)
  lastRobotPos.copy(nextPos)
  hasRobotPos = true
  robotGroup.visible = localLayers.robot
  robotBeacon.visible = usesMapPose.value
}

function updatePathLine(lineObj, pathMsg, zLift) {
  if (!lineObj) return
  const poses = pathMsg?.poses
  if (!Array.isArray(poses) || poses.length === 0) {
    lineObj.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3))
    return
  }
  const positions = new Float32Array(poses.length * 3)
  let count = 0
  for (let i = 0; i < poses.length; i++) {
    const p = poses[i].pose?.position || poses[i].position
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue
    if (Math.abs(p.x) > 250 || Math.abs(p.y) > 250 || Math.abs(p.z || 0) > 60) continue
    positions[count * 3] = p.x
    positions[count * 3 + 1] = p.y
    positions[count * 3 + 2] = (p.z || 0) + zLift
    count += 1
  }
  if (count === 0) return
  if (lineObj === trajLine && pathMsg?.header?.frame_id?.includes('camera_init') && hasCameraInitAnchor) {
    lineObj.position.copy(cameraInitPos)
    lineObj.quaternion.copy(cameraInitQuat)
  } else {
    lineObj.position.set(0, 0, 0)
    lineObj.quaternion.identity()
  }
  lineObj.geometry.setAttribute('position', new THREE.BufferAttribute(positions.subarray(0, count * 3), 3))
}

function updateTrajectory() {
  const path = props.isMapping
    ? props.fastlioPathData
    : (props.localizationPathData || props.fastlioPathData)
  updatePathLine(trajLine, path, 0.04)
  if (trajLine) trajLine.visible = localLayers.path
}

function updateInspectionRoute() {
  inspectionRouteOverlay?.update(props.inspectionRoute?.points, props.inspectionRoute?.progress)
}

function rebuildWaypoints() {
  if (!waypointGroup) return
  while (waypointGroup.children.length > 0) {
    const child = waypointGroup.children[0]
    waypointGroup.remove(child)
    child.geometry?.dispose()
    child.material?.dispose()
  }

  const all = [...(props.waypoints || [])]
  if (props.activeWaypoint) all.unshift(props.activeWaypoint)
  if (!props.multiPointMode && all.length === 0 && singleGoal.value) {
    all.push(singleGoal.value)
  }

  for (let i = 0; i < all.length; i++) {
    const wp = all[i]
    const isActive = (i === 0 && props.activeWaypoint) || (!props.multiPointMode && singleGoal.value)
    const color = isActive ? 0x34d399 : 0xfbbf24

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.28, 24),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })
    )
    ring.position.set(wp.x, wp.y, 0.02)
    waypointGroup.add(ring)

    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.03, 0.65, 10),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 })
    )
    pillar.rotation.x = Math.PI / 2
    pillar.position.set(wp.x, wp.y, 0.34)
    waypointGroup.add(pillar)
  }
}

function pickGroundPoint(event) {
  if (!renderer || !camera) return null
  const rect = renderer.domElement.getBoundingClientRect()
  const ndc = new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1
  )
  raycaster.setFromCamera(ndc, camera)
  const hit = new THREE.Vector3()
  groundPlane.constant = localPoseSelection.value ? -(props.mapData?.info?.origin?.position?.z ?? 0) : 0
  return raycaster.ray.intersectPlane(groundPlane, hit) ? hit : null
}

function withinOccupancyMap(point) {
  if (!mapMesh) return false
  const { width, height, resolution } = props.mapData.info
  const local = mapMesh.worldToLocal(point.clone())
  return Math.abs(local.x) <= width * resolution / 2 && Math.abs(local.y) <= height * resolution / 2
}

function updatePoseArrow(pose) {
  const marker = localPoseMarker ?? poseArrow
  if (!marker) return
  const visible = Boolean(posePicking.value && pose && [pose.x, pose.y, pose.yaw].every(Number.isFinite))
  marker.visible = visible
  if (!visible) return
  const surfaceZ = props.localPosePicking ? props.mapData?.info?.origin?.position?.z ?? 0 : 0
  marker.position.set(pose.x, pose.y, surfaceZ + 0.08)
  if (localPoseMarker) localPoseMarker.rotation.z = pose.yaw
  else poseArrow.setDirection(new THREE.Vector3(Math.cos(pose.yaw), Math.sin(pose.yaw), 0))
}

function releaseStagePointer(pointerId) {
  if (renderer?.domElement.hasPointerCapture(pointerId)) renderer.domElement.releasePointerCapture(pointerId)
}

function cancelPoseDrag(event) {
  if (!poseDrag || (event && poseDrag.pointerId !== event.pointerId)) return
  const { pointerId } = poseDrag
  poseDrag = null
  pointerDownPosition = null
  releaseStagePointer(pointerId)
  updatePoseArrow(props.localPosePicking ? props.draftPose : null)
}

function cancelViewDrag(event) {
  if (!viewDrag || (event && viewDrag.pointerId !== event.pointerId)) return
  const { pointerId } = viewDrag
  viewDrag = null
  releaseStagePointer(pointerId)
}

function cancelOrbitDrag(event) {
  if (!orbitDrag || (event && orbitDrag.pointerId !== event.pointerId)) return
  const { pointerId, rotating } = orbitDrag
  orbitDrag = null
  if (rotating) {
    controls.enableDamping = true
    controls.minPolarAngle = 0
  }
  releaseStagePointer(pointerId)
}

function cancelStageDrag(event) {
  cancelPoseDrag(event)
  cancelViewDrag(event)
  cancelOrbitDrag(event)
}

function panTopView(anchor, point) {
  const delta = new THREE.Vector3().subVectors(anchor, point)
  camera.position.add(delta)
  controls.target.add(delta)
  camera.updateMatrixWorld()
}

function updateViewDrag(event) {
  const point = pickGroundPoint(event)
  if (!point) return
  const { anchor } = viewDrag
  panTopView(anchor, point)
  hoverWorld.value = { x: anchor.x, y: anchor.y }
}

function onStageWheel(event) {
  if (!localPoseSelection.value || event.target !== renderer?.domElement || !camera?.isOrthographicCamera) return
  event.preventDefault()
  if (poseDrag || viewDrag) return
  const anchor = pickGroundPoint(event)
  if (!anchor) return
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewportHeight : 1
  const zoom = THREE.MathUtils.clamp(camera.zoom * Math.exp(-0.0013 * event.deltaY * unit), controls.minZoom, controls.maxZoom)
  if (zoom === camera.zoom) return
  camera.zoom = zoom
  camera.updateProjectionMatrix()
  const point = pickGroundPoint(event)
  if (point) panTopView(anchor, point)
  resizeLocalPoseMarker()
  if (robotBeacon) resizeRobotBeacon(viewportHeight)
}

function onStageContextMenu(event) {
  if (localPoseSelection.value && event.target === renderer?.domElement) event.preventDefault()
}

function rotateFromTopView(event) {
  const dx = event.clientX - orbitDrag.x
  const dy = event.clientY - orbitDrag.y
  if (!orbitDrag.rotating) {
    if (Math.hypot(dx, dy) <= 4) return
    const target = controls.target.clone()
    const halfHeight = (camera.top - camera.bottom) / (2 * camera.zoom)
    setCameraMode(false)
    const distance = halfHeight / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    const tilt = 0.22
    camera.position.copy(target).add(new THREE.Vector3(0, -distance * Math.sin(tilt), distance * Math.cos(tilt)))
    controls.target.copy(target)
    controls.minDistance = Math.min(controls.minDistance, distance * 0.5)
    controls.maxDistance = Math.max(controls.maxDistance, distance * 2.5)
    camera.far = Math.max(camera.far, controls.maxDistance * 2)
    camera.updateProjectionMatrix()
    controls.enableDamping = false
    controls.minPolarAngle = 0.10
    followRobot.value = false
    orbitDrag.rotating = true
  }
  controls.rotateLeft(2 * Math.PI * dx / viewportHeight)
  controls.rotateUp(2 * Math.PI * dy / viewportHeight)
  orbitDrag.x = event.clientX
  orbitDrag.y = event.clientY
}

function onStagePointerDown(event) {
  if (poseDrag || viewDrag || orbitDrag) return
  const startOrbit = props.localPosePicking && topView.value && !posePicking.value && event.button === 0 && event.pointerType !== 'touch'
  if (!startOrbit && !props.manualActions && !posePicking.value && selectedPersonId.value === null) return
  if (event.target !== renderer?.domElement) {
    pointerDownPosition = null
    return
  }
  if (startOrbit) {
    orbitDrag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, rotating: false }
    renderer.domElement.setPointerCapture(event.pointerId)
    return
  }
  if (localPoseSelection.value && event.button === 2 && camera?.isOrthographicCamera) {
    const anchor = pickGroundPoint(event)
    if (!anchor) return
    viewDrag = { pointerId: event.pointerId, anchor }
    renderer.domElement.setPointerCapture(event.pointerId)
    event.preventDefault()
    return
  }
  pointerDownPosition = { x: event.clientX, y: event.clientY, button: event.button, id: event.pointerId, dragged: false }
  if (!posePicking.value || event.button !== 0) return
  const pt = pickGroundPoint(event)
  if (!pt || (props.localPosePicking && !withinOccupancyMap(pt))) return
  const yaw = props.localPosePicking ? props.draftPose?.yaw ?? props.mapPose?.yaw ?? 0 : 0
  poseDrag = { pointerId: event.pointerId, point: pt, yaw }
  renderer.domElement.setPointerCapture(event.pointerId)
  if (controls) controls.enabled = false
  updatePoseArrow({ x: pt.x, y: pt.y, yaw })
}

function onStagePointerMove(event) {
  if (orbitDrag?.pointerId === event.pointerId) {
    if (event.buttons & 1) rotateFromTopView(event)
    else cancelOrbitDrag(event)
    hoverWorld.value = null
    return
  }
  if (viewDrag?.pointerId === event.pointerId) {
    if (event.buttons & 2) updateViewDrag(event)
    else cancelViewDrag(event)
    return
  }
  const down = pointerDownPosition
  if (down?.id === event.pointerId && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6) down.dragged = true
  const pt = pickGroundPoint(event)
  hoverWorld.value = pt ? { x: pt.x, y: pt.y } : null
  if (poseDrag?.pointerId === event.pointerId && pt) {
    if (!(event.buttons & 1)) {
      cancelPoseDrag(event)
      return
    }
    const { point } = poseDrag
    const dx = pt.x - point.x
    const dy = pt.y - point.y
    if (Math.hypot(dx, dy) > 0.05) poseDrag.yaw = Math.atan2(dy, dx)
    updatePoseArrow({ x: point.x, y: point.y, yaw: poseDrag.yaw })
  }
}

function onStagePointerUp(event) {
  if (orbitDrag?.pointerId === event.pointerId) {
    if (event.button === 0) {
      rotateFromTopView(event)
      if (!orbitDrag.rotating) closePersonDetails()
    }
    cancelOrbitDrag(event)
    return
  }
  if (viewDrag?.pointerId === event.pointerId) {
    if (event.button === 2) updateViewDrag(event)
    cancelViewDrag(event)
    return
  }
  if (poseDrag && poseDrag.pointerId !== event.pointerId) return
  const down = pointerDownPosition
  pointerDownPosition = null
  if (down?.id === event.pointerId && down.button === 0 && !down.dragged && event.target === renderer?.domElement &&
    Math.hypot(event.clientX - down.x, event.clientY - down.y) <= 6) closePersonDetails()
  if (poseDrag && posePicking.value) {
    if (event.button !== 0) {
      cancelPoseDrag(event)
      return
    }
    const { point, yaw: lastYaw } = poseDrag
    const pt = pickGroundPoint(event) || point
    const dx = pt.x - point.x
    const dy = pt.y - point.y
    const value = { x: point.x, y: point.y, yaw: Math.hypot(dx, dy) > 0.05 ? Math.atan2(dy, dx) : lastYaw }
    cancelPoseDrag(event)
    updatePoseArrow(props.localPosePicking ? value : null)
    emit('initial-pose-set', value)
    return
  }
  if (!props.manualActions) return
  if (!down || down.button !== 0 || event.target !== renderer?.domElement) return
  if (Math.hypot(event.clientX - down.x, event.clientY - down.y) <= 8) {
    onStageDblClick(event)
  }
}

function onStageDblClick(event) {
  if (!props.manualActions || !props.connected || props.isSettingPose) return
  if (!props.isNavigating && !props.isLocalizing && !props.multiPointMode) return
  if (event.target !== renderer?.domElement) return
  const now = performance.now()
  if (now - lastGoalClickTime < 300) return
  lastGoalClickTime = now
  const pt = pickGroundPoint(event)
  if (!pt) return
  if (props.multiPointMode) {
    singleGoal.value = null
    emit('waypoint-add', { x: pt.x, y: pt.y })
  } else {
    singleGoal.value = { x: pt.x, y: pt.y }
    rebuildWaypoints()
    emit('goal-set', { x: pt.x, y: pt.y })
  }
}

function resetCamera() {
  if (!camera || !controls) return
  if (localPoseSelection.value) {
    setTopView()
    return
  }
  if (topView.value) setCameraMode(false)
  if (fitSavedCloud()) {
    if (usesMapPose.value) followRobot.value = false
    return
  }
  controls.maxDistance = 65
  camera.far = 160
  camera.updateProjectionMatrix()
  const target = hasRobotPos ? lastRobotPos : new THREE.Vector3(0, 0, 0.2)
  controls.target.set(target.x, target.y, 0.2)
  camera.position.set(target.x - 6.5, target.y - 6.5, 5.8)
  controls.update()
}

function setTopView() {
  if (!camera || !controls) return
  if (!topView.value) setCameraMode(true)
  followRobot.value = false
  if (fitSavedCloud()) return
  const target = hasRobotPos ? lastRobotPos : new THREE.Vector3(0, 0, 0)
  fitTopView(target, 7)
}

watch(posePicking, (posing) => {
  if (controls) controls.enabled = !posing
  cancelStageDrag()
  if (posing && props.localPosePicking) setTopView()
  updatePoseArrow(props.localPosePicking ? props.draftPose : null)
})
watch(() => props.draftPose, (draft) => {
  if (props.localPosePicking && !poseDrag) updatePoseArrow(draft)
}, { deep: true })

function updateTransforms(newData) {
  if (!newData?.transforms) return
  for (const tf of newData.transforms) {
    if (!tf.header?.frame_id || !tf.child_frame_id || !tf.transform) continue
    const key = `${tf.header.frame_id.replace(/^\/+/, '')}|${tf.child_frame_id.replace(/^\/+/, '')}`
    tfTree[key] = tf.transform
  }
  updateRobotPoseFromTfOrOdom()
  flushRegisteredCloud()
  if (props.scanData) {
    const tf = resolveFrameInMap(props.scanData.header?.frame_id || 'base_scan')
    if (tf && scanPoints) {
      scanPoints.position.set(tf.translation.x, tf.translation.y, tf.translation.z || 0)
      scanPoints.quaternion.set(tf.rotation.x, tf.rotation.y, tf.rotation.z, tf.rotation.w)
    }
  }
}

watch(() => props.tfData, updateTransforms)
watch(() => props.connected, (isConn) => {
  if (!isConn) {
    for (const k of Object.keys(tfTree)) delete tfTree[k]
    if (!usesMapPose.value) {
      hasRobotPos = false
      syncLayerVisibility()
    }
    clearGlobalMap()
  }
})

watch(() => props.isMapping, (mapping) => {
  if (mapping) {
    clearGlobalMap()
    if (props.historicalPreview) resetCamera()
  }
  else pendingRegisteredCloud = null
  syncLayerVisibility()
  updateTrajectory()
})
watch(() => props.odomData, updateRobotPoseFromTfOrOdom)
watch([() => props.mapPose, usesMapPose], updateRobotPoseFromTfOrOdom, { deep: true })
watch(followRobot, (follow) => {
  if (!follow || !usesMapPose.value || !hasRobotPos || !camera || !controls) return
  const offset = camera.position.clone().sub(controls.target)
  if (!topView.value) offset.clampLength(0, 6)
  controls.target.copy(lastRobotPos)
  camera.position.copy(lastRobotPos).add(offset)
  controls.update()
})
watch(() => props.mapData, updateOccupancyMap)
watch(() => props.scanData, updateLaserScan)
watch(() => props.pointCloudData, updateLiveCloud)
watch(() => props.registeredCloudData, updateRegisteredCloud)
watch(() => props.planData, (msg) => updatePathLine(planLine, msg, 0.06))
watch(() => props.inspectionRoute, updateInspectionRoute)
watch(() => [props.people, props.enablePersonLayer], updatePersonMarkers, { deep: true })
watch(() => props.mapPose?.mapId, () => closePersonDetails())
watch([selectedPerson, selectedPersonTarget], ([person, target]) => {
  if (!person || !target) closePersonDetails()
  else positionPersonDetails()
}, { flush: 'post' })
watch(personDetailsRef, (panel, _, onCleanup) => {
  if (!panel) return
  const observer = new ResizeObserver(positionPersonDetails)
  observer.observe(panel)
  onCleanup(() => observer.disconnect())
  positionPersonDetails()
}, { flush: 'post' })
watch(stageOverlayRef, (overlay, _, onCleanup) => {
  const invalidateLayout = () => personMarkers?.invalidateLayout()
  invalidateLayout()
  if (!overlay) return
  const updateOverlayBounds = () => {
    const stage = stageRef.value?.getBoundingClientRect()
    const footer = stageFooterRef.value?.getBoundingClientRect()
    overlayBottomInset.value = stage && footer ? Math.max(0, stage.bottom - footer.top) : 0
    invalidateLayout()
  }
  const sizeObserver = new ResizeObserver(updateOverlayBounds)
  const positionObserver = typeof MutationObserver === 'function' ? new MutationObserver(invalidateLayout) : null
  for (const block of [overlay, ...overlay.querySelectorAll('[data-scene-obstacle]')]) {
    sizeObserver.observe(block)
    positionObserver?.observe(block, { attributeFilter: ['style'] })
  }
  if (stageFooterRef.value) sizeObserver.observe(stageFooterRef.value)
  const coordinates = stageFooterRef.value?.querySelector('.scene-coordinates')
  if (coordinates) sizeObserver.observe(coordinates)
  updateOverlayBounds()
  onCleanup(() => {
    sizeObserver.disconnect()
    positionObserver?.disconnect()
  })
}, { flush: 'post' })
watch(() => props.fastlioPathData, updateTrajectory)
watch(() => props.localizationPathData, updateTrajectory)
watch(() => props.localizationData, updateRobotPoseFromTfOrOdom)
watch(() => props.globalMapData, updateGlobalMap)
watch([() => props.waypoints, () => props.activeWaypoint, () => props.multiPointMode], rebuildWaypoints, { deep: true })
watch(() => props.isNavigating, (nav) => {
  if (!nav) {
    singleGoal.value = null
    rebuildWaypoints()
  }
})
watch(localLayers, syncLayerVisibility, { deep: true })
watch(showOccupancy, syncLayerVisibility)

function exportGlobalMapPoints() {
  return Array.from(mapPositions.subarray(0, mapPointCount.value * 3))
}

defineExpose({
  clearGlobalMap,
  exportGlobalMapPoints
})

onMounted(() => {
  if (!stageRef.value) return
  resizeStage()
  resizeObserver = new ResizeObserver(resizeStage)
  resizeObserver.observe(stageRef.value)

  initThree()
  if (!renderer) return
  if (props.tfData) updateTransforms(props.tfData)
  if (props.mapData) updateOccupancyMap(props.mapData)
  if (props.scanData) updateLaserScan(props.scanData)
  if (props.registeredCloudData) updateRegisteredCloud(props.registeredCloudData)
  if (props.pointCloudData) updateLiveCloud(props.pointCloudData)
  if (props.globalMapData) updateGlobalMap(props.globalMapData)
  if (props.planData) updatePathLine(planLine, props.planData, 0.06)
  updateInspectionRoute()
  updatePersonMarkers()
  updateTrajectory()
  updateRobotPoseFromTfOrOdom()
  rebuildWaypoints()
  if (props.localPosePicking && posePicking.value) {
    setTopView()
    updatePoseArrow(props.draftPose)
  }
})

onBeforeUnmount(() => {
  if (animFrameId) cancelAnimationFrame(animFrameId)
  resizeObserver?.disconnect()
  controls?.dispose()
  inspectionRouteOverlay?.dispose()
  personMarkers?.dispose()
  mapTexture?.dispose()
  savedMapPoints?.geometry.dispose()
  savedMapPoints?.material.dispose()
  robotBeacon?.material.map.dispose()
  robotBeacon?.material.dispose()
  localPoseMarker?.geometry.dispose()
  localPoseMarker?.material.map.dispose()
  localPoseMarker?.material.dispose()
  gridHelper?.dispose()
  renderer?.dispose()
  renderer?.forceContextLoss()
  if (renderer?.domElement?.parentNode) {
    renderer.domElement.parentNode.removeChild(renderer.domElement)
  }
})
</script>

<style scoped>
.scene3d-card {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 360px;
}

.scene3d-header {
  gap: 10px;
  flex-wrap: wrap;
  min-height: 50px;
  padding: 8px 14px;
}

.scene3d-title {
  display: flex;
  align-items: center;
  gap: 10px;
}

.scene3d-title span {
  display: block;
  color: var(--accent-primary);
  font-family: var(--font-mono);
  font-size: 0.68rem;
  letter-spacing: 0.06em;
}

.scene3d-title strong {
  display: block;
  color: var(--text-primary);
  font-size: var(--text-sm);
  font-weight: 600;
}

.scene3d-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.pts-badge {
  padding: 3px 8px;
  border: 1px solid var(--border-color);
  border-radius: 999px;
  color: var(--text-muted);
  background: var(--bg-soft);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
}

.pts-badge.active {
  border-color: rgba(52, 211, 153, 0.3);
  color: var(--success);
  background: rgba(52, 211, 153, 0.08);
}

.btn-mini {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 9px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  color: var(--text-secondary);
  background: var(--bg-soft);
  font-size: var(--text-xs);
  cursor: pointer;
}

.btn-mini:hover {
  border-color: var(--accent-primary);
  color: var(--accent-primary);
}

.btn-mini.active {
  border-color: rgba(34, 211, 238, 0.45);
  color: var(--accent-primary);
  background: rgba(34, 211, 238, 0.12);
}

.scene3d-body {
  position: relative;
  flex: 1;
  min-height: 0;
}

.scene3d-stage {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 360px;
  overflow: hidden;
  background: var(--bg-primary);
}

.scene3d-stage > :deep(canvas) {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}

.scene3d-overlay {
  position: absolute;
  inset: 0;
  z-index: 3;
  container-type: size;
  pointer-events: none;
}

.scene3d-overlay-content {
  position: absolute;
  top: 12px;
  left: 12px;
  pointer-events: auto;
}

.scene3d-overlay-content:has([data-scene-obstacle]) {
  pointer-events: none;
}

.scene3d-overlay-content :deep([data-scene-obstacle]) {
  pointer-events: auto;
}

.scene3d-person-targets,
.scene3d-person-details {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.scene3d-person-targets {
  z-index: 2;
}

.scene3d-person-target {
  position: absolute;
  margin: 0;
  border: 0;
  border-radius: 9px;
  padding: 0;
  background: transparent;
  pointer-events: auto;
  cursor: pointer;
  touch-action: none;
}

.scene3d-person-target:hover,
.scene3d-person-target:focus-visible {
  outline: 2px solid #c1afff;
  outline-offset: 2px;
}

.scene3d-person-details {
  z-index: 5;
  container-type: size;
}

.scene3d-person-panel {
  position: absolute;
  top: 0;
  left: 0;
  width: max(150px, calc(min(25cqw, 25cqh) + 20px));
  max-width: calc(100% - 16px);
  max-height: calc(100% - 16px);
  overflow: auto;
  overscroll-behavior: contain;
  visibility: hidden;
  pointer-events: auto;
  cursor: auto;
}

.scene3d-person-panel:focus {
  outline: none;
}

.scene3d-offline-banner {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 4;
  padding: 6px 12px;
  border: 1px solid var(--border-color);
  border-radius: 999px;
  color: var(--text-secondary);
  background: rgba(7, 17, 31, 0.84);
  font-size: var(--text-xs);
  white-space: nowrap;
  pointer-events: none;
}

.scene3d-hint {
  position: absolute;
  top: 12px;
  left: 12px;
  z-index: 4;
  padding: 6px 11px;
  border-radius: 7px;
  font-size: var(--text-xs);
  pointer-events: none;
}

.scene3d-hint.goal {
  border: 1px solid rgba(34, 211, 238, 0.3);
  color: var(--accent-primary);
  background: rgba(7, 17, 31, 0.85);
}

.scene3d-hint.pose {
  border: 1px solid rgba(251, 191, 36, 0.35);
  color: var(--warning);
  background: rgba(7, 17, 31, 0.88);
}

.inspection-route-legend {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 4;
  display: flex;
  gap: 12px;
  padding: 5px 9px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-elevated);
  color: var(--text-secondary);
  font-size: var(--text-xs);
  pointer-events: none;
}

.inspection-route-legend span {
  display: flex;
  align-items: center;
  gap: 5px;
}

.inspection-route-legend i {
  width: 13px;
  height: 3px;
  border-radius: 2px;
}

.route-pending { background: #ee29b5; }
.route-visited { background: #16ba59; }
.inspection-route-legend .route-point {
  width: 7px;
  height: 7px;
  border: 1px solid #f8fafc;
  border-radius: 1px;
  background: #fbbf24;
  transform: rotate(45deg);
}

.scene3d-footer {
  position: absolute;
  z-index: 4;
  right: 12px;
  left: 12px;
  bottom: 10px;
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 5px;
  pointer-events: none;
}

.scene3d-layer-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  max-width: 100%;
  padding: 5px 7px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: rgba(7, 17, 31, 0.82);
  backdrop-filter: blur(8px);
  pointer-events: auto;
}

.layer-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 6px;
  border-radius: 5px;
  color: var(--text-secondary);
  font-size: var(--text-xs);
  cursor: pointer;
}

.layer-pill input {
  accent-color: var(--accent-primary);
}

.scene3d-coords {
  margin-inline-start: auto;
  padding: 5px 9px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  color: var(--text-secondary);
  background: rgba(7, 17, 31, 0.82);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  pointer-events: none;
}
</style>
