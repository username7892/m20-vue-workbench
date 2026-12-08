<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { createPointCloudRenderer } from './pointCloudRenderer.js'

const props = defineProps({
  map: Object,
  pose: Object,
  draftPose: Object,
  route: Array,
  people: Array,
  layers: Object,
  picking: Boolean,
  spatialPose: Boolean,
  emphasizeRoute: Boolean,
  appearance: { type: String, default: 'dark' },
  cloudStyle: { type: String, default: 'current' },
  points: { type: Float32Array, default: undefined },
  scanPoints: Float32Array,
  scanPointSize: { type: Number, default: 4 },
  raster: { type: Uint8Array, default: undefined },
})
const emit = defineEmits(['pose-picked', 'cursor', 'count', 'following', 'top-view'])
const stage = ref(null)
const unavailable = ref(false)
const validMap = computed(() => {
  const map = props.map
  return map && Number.isFinite(map.width) && Number.isFinite(map.height) && map.width > 0 && map.height > 0
})
const emptyRoute = []
let viewer = null

function applyMap() {
  viewer?.setMap(validMap.value ? props.map : null, props.points, props.raster)
}

function applyRoute() {
  viewer?.setRoute(props.route ?? props.map?.route ?? emptyRoute)
}

function validPose(pose) {
  if (!pose || !Number.isFinite(pose.x) || !Number.isFinite(pose.y)) return null
  return { x: pose.x, y: pose.y, yaw: Number.isFinite(pose.yaw) ? pose.yaw : 0 }
}

function applyPose() {
  const pose = validPose(props.pose)
  if (pose && props.spatialPose) {
    const { z, roll, pitch } = props.pose
    viewer?.setPose({ ...pose, z, roll, pitch })
  } else {
    viewer?.setPose(pose)
  }
}

function applyDraftPose() {
  viewer?.setDraftPose(props.draftPose === undefined ? undefined : validPose(props.draftPose))
}

onMounted(() => {
  try {
    viewer = createPointCloudRenderer(stage.value, {
      picked: value => emit('pose-picked', value),
      cursor: value => emit('cursor', value),
      count: value => emit('count', value),
      following: value => emit('following', value),
      topView: value => emit('top-view', value),
    }, { emphasizeRoute: props.emphasizeRoute })
  } catch {
    unavailable.value = true
    emit('count', 0)
    return
  }
  emit('top-view', false)
  viewer.setAppearance(props.appearance)
  viewer.setCloudStyle(props.cloudStyle)
  viewer.setLayers(props.layers)
  applyMap()
  viewer.setScanPointSize(props.scanPointSize)
  viewer.setScanPoints(props.scanPoints)
  applyRoute()
  applyPose()
  viewer.setPeople(props.people)
  viewer.setPicking(props.picking)
  applyDraftPose()
})
onBeforeUnmount(() => viewer?.dispose())

watch(() => [
  props.map, props.map?.width, props.map?.height, props.map?.originX, props.map?.originY,
  props.map?.originYaw, props.map?.seed, props.map?.widthCells, props.map?.heightCells, props.points, props.raster,
], applyMap)
watch(() => props.scanPointSize, value => viewer?.setScanPointSize(value))
watch(() => props.scanPoints, value => viewer?.setScanPoints(value))
watch(() => [props.route, props.map?.route], applyRoute, { deep: true })
watch(() => props.people, value => viewer?.setPeople(value))
watch(() => [props.pose, props.spatialPose], applyPose, { deep: true })
watch(() => [props.draftPose, props.draftPose?.x, props.draftPose?.y, props.draftPose?.yaw], applyDraftPose)
watch(() => props.layers, value => viewer?.setLayers(value), { deep: true })
watch(() => props.picking, value => viewer?.setPicking(value))
watch(() => props.appearance, value => viewer?.setAppearance(value))
watch(() => props.cloudStyle, value => viewer?.setCloudStyle(value))

defineExpose({
  reset: () => viewer?.reset(),
  top: () => viewer?.top(),
  follow: () => viewer?.follow() ?? false,
})
</script>

<template>
  <div ref="stage" class="point-stage" :class="{ 'is-picking': picking }" :data-appearance="appearance">
    <div v-if="unavailable" class="scene-status" role="status">当前浏览器无法启动三维渲染</div>
    <div v-else-if="!validMap" class="scene-status" role="status">选择地图后查看三维场景</div>
  </div>
</template>

<style scoped>
.point-stage {
  position: relative;
  isolation: isolate;
  flex: 1;
  min-width: 0;
  min-height: 145px;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #0b1523;
}
.point-stage[data-appearance='light'] { background: #edf2f7; }
.point-stage :deep(canvas) {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
  cursor: grab;
}
.point-stage :deep(canvas:active) { cursor: grabbing; }
.point-stage.is-picking :deep(canvas) { cursor: crosshair; }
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
.point-stage[data-appearance='light'] .scene-status { color: #46617d; }
</style>
