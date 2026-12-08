<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { createOccupancyRenderer } from './occupancyRenderer.js'
import { occupancyAppearance } from './mapAppearance.js'

const props = defineProps({
  map: Object,
  pose: Object,
  draftPose: Object,
  route: Array,
  layers: Object,
  picking: Boolean,
  requirePoseDrag: Boolean,
  pointPicking: Boolean,
  pointAdjusting: Boolean,
  followMode: { type: Boolean, default: undefined },
  smoothFollow: Boolean,
  sceneStyle: Boolean,
  appearance: { type: String, default: 'dark' },
  points: { type: Float32Array, default: undefined },
  raster: { type: Uint8Array, default: undefined },
})
const emit = defineEmits(['pose-picked', 'point-picked', 'point-right-picked', 'cursor', 'count', 'following', 'zoom'])
const canvas = ref(null)
const unavailable = ref(false)
const stageStyle = computed(() => props.sceneStyle ? { backgroundColor: occupancyAppearance(props.appearance).backdrop } : undefined)
const validMap = computed(() => {
  const map = props.map
  return map && Number.isFinite(map.width) && Number.isFinite(map.height) && map.width > 0 && map.height > 0
})
const canvasLabel = computed(() => {
  if (props.picking) return '二维占据栅格，按下后拖动设定朝向'
  if (props.pointAdjusting) return '二维占据栅格，右键选择巡检点与新位置'
  if (props.pointPicking) return '二维占据栅格，点击添加巡检点'
  return '二维占据栅格地图'
})
const emptyRoute = []
let viewer = null

function applyMap() {
  viewer?.setMap(validMap.value ? props.map : null, props.points, props.raster)
}

function normalizedPose(pose) {
  if (!pose || !Number.isFinite(pose.x) || !Number.isFinite(pose.y)) return null
  return { x: pose.x, y: pose.y, yaw: Number.isFinite(pose.yaw) ? pose.yaw : 0 }
}

function applyPose() {
  viewer?.setPose(normalizedPose(props.pose))
}

function applyFollowMode() {
  if (props.followMode !== undefined) viewer?.setFollowMode(props.followMode)
}

function applyDraftPose() {
  viewer?.setDraftPose(normalizedPose(props.draftPose))
}

function applyRoute() {
  viewer?.setRoute(props.route ?? props.map?.route ?? emptyRoute)
}

onMounted(() => {
  try {
    viewer = createOccupancyRenderer(canvas.value, {
      picked: value => emit('pose-picked', value),
      pointPicked: value => emit('point-picked', value),
      pointRightPicked: value => emit('point-right-picked', value),
      cursor: value => emit('cursor', value),
      count: value => emit('count', value),
      following: (value, manual) => emit('following', value, manual),
      zoom: value => emit('zoom', value),
    }, { smoothFollow: props.smoothFollow, sceneStyle: props.sceneStyle, requirePoseDrag: props.requirePoseDrag })
    viewer.setAppearance(props.appearance)
    viewer.setLayers(props.layers)
    applyMap()
    applyPose()
    applyDraftPose()
    applyRoute()
    viewer.setPicking(props.picking)
    viewer.setPointPicking(props.pointPicking)
    viewer.setPointAdjusting(props.pointAdjusting)
    applyFollowMode()
  } catch {
    viewer?.dispose()
    viewer = null
    unavailable.value = true
    emit('count', 0)
  }
})
onBeforeUnmount(() => viewer?.dispose())

watch(() => [
  props.map, props.map?.width, props.map?.height, props.map?.originX, props.map?.originY,
  props.map?.originYaw, props.map?.seed, props.map?.widthCells, props.map?.heightCells, props.points, props.raster,
], applyMap)
watch(() => [props.pose?.x, props.pose?.y, props.pose?.yaw], applyPose)
watch(() => [props.draftPose?.x, props.draftPose?.y, props.draftPose?.yaw], applyDraftPose)
watch(() => [props.route, props.map?.route], applyRoute, { deep: true })
watch(() => props.layers, value => viewer?.setLayers(value), { deep: true })
watch(() => props.picking, value => viewer?.setPicking(value))
watch(() => props.pointPicking, value => viewer?.setPointPicking(value))
watch(() => props.pointAdjusting, value => viewer?.setPointAdjusting(value))
watch(() => props.appearance, value => viewer?.setAppearance(value))
watch(() => [props.followMode, props.map, props.pose, props.picking, props.pointPicking, props.pointAdjusting],
  applyFollowMode, { flush: 'post' })

defineExpose({
  reset: () => viewer?.reset(),
  top: () => viewer?.top(),
  follow: () => viewer?.follow() ?? false,
})
</script>

<template>
  <div class="occupancy-stage" :class="{ 'is-picking': picking || pointPicking || pointAdjusting }"
    :data-appearance="appearance" :style="stageStyle">
    <canvas
      ref="canvas"
      tabindex="0"
      :aria-label="canvasLabel"
    ></canvas>
    <div v-if="unavailable" class="scene-status" role="status">当前浏览器无法绘制二维地图</div>
    <div v-else-if="!validMap" class="scene-status" role="status">选择地图后查看二维栅格</div>
  </div>
</template>

<style scoped>
.occupancy-stage {
  position: relative;
  isolation: isolate;
  flex: 1;
  min-width: 0;
  min-height: 145px;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #0a1320;
}
.occupancy-stage[data-appearance='light'] { background: #eaf0f6; }
canvas {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
  cursor: grab;
}
canvas:active { cursor: grabbing; }
canvas:focus-visible { outline: 2px solid #74dbef; outline-offset: -3px; }
.occupancy-stage[data-appearance='light'] canvas:focus-visible { outline-color: #216783; }
.is-picking canvas { cursor: crosshair; }
.scene-status {
  position: absolute;
  z-index: 1;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 1rem;
  color: #a8bbcf;
  font-size: .88rem;
  text-align: center;
  pointer-events: none;
}
.occupancy-stage[data-appearance='light'] .scene-status { color: #46617d; }
</style>
