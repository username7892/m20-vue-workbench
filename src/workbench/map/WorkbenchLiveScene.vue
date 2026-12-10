<script setup>
import { computed, ref, shallowRef, watch } from 'vue'
import { Compass, Crosshair, Focus, Layers3, Map, RotateCcw } from 'lucide-vue-next'
import { request } from '../../m20-console/api'
import { createPoller } from '../../m20-console/polling'
import { readMapGrid, readMapPointCloud } from '../../m20-console/readMapAssets'
import { clipPointCloudHeight } from '../../m20-console/pointCloudFilters.js'
import LayerCheckboxes from '../LayerCheckboxes.vue'
import OccupancyStage from './OccupancyStage.vue'
import PointCloudStage from './PointCloudStage.vue'
import SceneCoordinates from './SceneCoordinates.vue'
import WorkbenchSceneOverlays from './WorkbenchSceneOverlays.vue'
import { mapAppearance, occupancyAppearance } from './mapAppearance.js'
import { mappingPointLimit } from './mappingPointHistory'
import { useWorkbenchScan } from '../useWorkbenchScan'

const props = defineProps({ pose: Object, appearance: String, cloudStyle: String, mode: String, activeMapId: String,
  catalogError: String, changingMap: Boolean, picking: Boolean, draftPose: Object, route: Array, mapping: Boolean, mappingName: String })
const emit = defineEmits(['pose-picked'])
const activeMapId = computed(() => props.activeMapId)
const gridResult = shallowRef(null)
const cloudResult = shallowRef(null)
const gridAsset = computed(() => gridResult.value?.data)
const assets = computed(() => {
  const grid = gridAsset.value
  const cloud = cloudResult.value?.data
  if (grid) return { ...grid, points: cloud?.points }
  if (!cloud) return null
  const { points, bounds } = cloud
  return { map: { id: cloudResult.value.id, archived: true, originX: bounds.minX, originY: bounds.minY, originYaw: 0,
    width: Math.max(1, bounds.maxX - bounds.minX), height: Math.max(1, bounds.maxY - bounds.minY) }, points }
})
const reload = ref(0)
const stage = ref(null)
const cursor = ref(null)
const following = ref(false)
const rasterFollowKey = 'm20-workbench-live-raster-follow'
const rasterFollow = ref(initialRasterFollow())
const top = ref(false)
const minimapOpen = ref(true)
const cameraOpen = ref(false)
const cameraEnlarged = ref(false)
const cameras = shallowRef([])
const layers3D = ref({ grid: true, plan: true, cloud: true, robot: true, route: true, liveScan: false, clipTop: false })
const layers2D = ref({ grid: true, plan: true, cloud: false, robot: true, clean: true, route: true })
const rasterView = computed(() => props.mode === 'raster')
const assetErrors = computed(() => [gridResult.value?.error, !rasterView.value && cloudResult.value?.error].filter(Boolean))
const mappingPreview = computed(() => props.mapping && !rasterView.value)
const radarMap = { id: 'mapping-lidar', archived: true, originX: -8, originY: -8, originYaw: 0, width: 16, height: 16 }
const viewMap = computed(() => mappingPreview.value ? radarMap : assets.value?.map)
const viewRaster = computed(() => mappingPreview.value ? undefined : assets.value?.raster)
const viewRoute = computed(() => mappingPreview.value ? undefined : props.route)
const ready = computed(() => rasterView.value ? Boolean(viewRaster.value) : Boolean(viewMap.value))
const selectedLayers = computed(() => rasterView.value ? layers2D.value : layers3D.value)
const heightLimit = ref(2.6)
const hideScanGround = ref(true)
const hideMappingGround = ref(false)
const hideGround = computed({
  get: () => mappingPreview.value ? hideMappingGround.value : hideScanGround.value,
  set(value) {
    if (mappingPreview.value) hideMappingGround.value = value
    else hideScanGround.value = value
  },
})
const groundLimit = ref(-0.10)
const scanPointSize = ref(4)
const scanSource = ref('aligned')
const clipTop = computed(() => !rasterView.value && layers3D.value.clipTop)
const scanEnabled = computed(() => props.mapping || (!rasterView.value && ready.value && layers3D.value.liveScan && !props.catalogError && !props.changingMap))
const scanMapId = computed(() => props.mapping ? '' : activeMapId.value)
const mapRevision = computed(() => !props.mapping && props.pose?.mapId === activeMapId.value ? props.pose?.mapRevision : undefined)
const scanView = computed(() => props.mapping ? 'mapping' : scanSource.value)
const { scan, status: scanStatus, mappingPose, mappingPoints } = useWorkbenchScan(scanEnabled, scanMapId, mapRevision, scanView)
const mappingCoordinates = computed(() => Boolean(mappingPose.value || mappingPoints.value))
const previewPoints = computed(() => mappingPreview.value && mappingCoordinates.value ? mappingPoints.value : scan.value?.points)
const displayMapPoints = computed(() => {
  if (mappingPreview.value) return undefined
  const points = assets.value?.points
  return clipTop.value ? clipPointCloudHeight(points, heightLimit.value) : points
})
const displayScanPoints = computed(() => clipPointCloudHeight(
  previewPoints.value,
  clipTop.value ? heightLimit.value : Infinity,
  hideGround.value ? groundLimit.value : -Infinity,
))
const scanColor = computed(() => mapAppearance(props.appearance).cloud.liveScan)
const patrolColors = computed(() => occupancyAppearance(props.appearance))
const visitedCount = computed(() => props.route?.filter(point => point.visited).length ?? 0)
const gridSize = computed(() => assets.value?.raster ? `${assets.value.map.widthCells} × ${assets.value.map.heightCells}` : '')
const relocationMap = computed(() => {
  const map = gridAsset.value?.map
  if (!map || map.id !== activeMapId.value) return null
  const { id, widthCells, heightCells, resolution, originX, originY, originYaw } = map
  return { id, metadata: { width: widthCells, height: heightCells, resolution, originX, originY, originYaw } }
})
defineExpose({ gridSize, relocationMap })
const posePicking = computed(() => rasterView.value && props.picking)
const renderLayers = computed(() => mappingPreview.value
  ? { grid: layers3D.value.grid, liveScan: true, plan: false, cloud: false, robot: layers3D.value.robot, route: false }
  : { ...selectedLayers.value, plan: posePicking.value || selectedLayers.value.plan,
      rasterFloor: !rasterView.value && selectedLayers.value.plan })
const layerItems = computed(() => mappingPreview.value ? [['grid', '网格'], ['robot', '机器狗'], ['clipTop', '隐藏顶部']] : [
  ['grid', '网格'],
  ...(assets.value?.raster ? [['plan', '栅格地图']] : []),
  ...(assets.value?.points ? [['cloud', rasterView.value ? '点云投影' : '点云地图']] : []),
  ...(props.route?.length ? [['route', '巡检路线']] : []),
  ['robot', '机器狗'],
  ...(rasterView.value ? [['clean', '去毛刺']] : []),
  ...(!rasterView.value ? [['liveScan', '实时激光点云'], ['clipTop', '隐藏顶部']] : []),
])

const poseOnMap = computed(() => {
  if (mappingPreview.value) return mappingPose.value
  const pose = props.pose
  return ready.value && pose?.frame === 'map' && pose.mapId === viewMap.value.id ? pose : null
})

function initialRasterFollow() {
  try { return localStorage.getItem(rasterFollowKey) !== '0' } catch { return true }
}

function updateFollowing(value, manual) {
  following.value = value
  if (rasterView.value && manual) {
    rasterFollow.value = value
    try { localStorage.setItem(rasterFollowKey, value ? '1' : '0') } catch { /* 当前会话继续使用。 */ }
  }
}

watch([cameraOpen, rasterView], ([open, raster], _, onCleanup) => {
  if (!open || raster) return
  const controller = new AbortController()
  const poller = createPoller(async () => {
    try {
      const video = await request('/api/system/video', { signal: controller.signal })
      if (controller.signal.aborted) return
      cameras.value = (video?.enabled && Array.isArray(video.cameras) ? video.cameras : [])
        .filter(camera => camera.id && camera.name && camera.playerUrl)
        .map(camera => ({ id: camera.id, label: camera.name, type: 'iframe', url: camera.playerUrl,
          snapshotUrl: ['front', 'rear'].includes(camera.id) ? `/api/workbench/cameras/${camera.id}/snapshot` : undefined }))
    } catch { /* Keep the last playable source while the video catalog reconnects. */ }
  }, 15000)
  poller.start()
  onCleanup(() => {
    poller.stop()
    controller.abort()
    cameras.value = []
  })
})

watch(() => props.mode, () => {
  cursor.value = null
  following.value = false
  top.value = false
})

let lastRevision
watch([() => props.pose?.mapId, () => props.pose?.mapRevision], ([id, revision]) => {
  if (!id || !revision) return
  if (lastRevision?.id === id && lastRevision.revision !== revision) reload.value++
  lastRevision = { id, revision }
}, { immediate: true })

watch([activeMapId, reload], ([id], _, onCleanup) => {
  gridResult.value = null
  cloudResult.value = null
  cursor.value = null
  following.value = false
  top.value = false
  if (!id) return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  async function load(read, result) {
    try {
      const data = await read(id, controller.signal, true)
      if (!controller.signal.aborted) result.value = { id, data }
    } catch (error) {
      if (!controller.signal.aborted) result.value = { error: error instanceof Error ? error.message : String(error) }
    }
  }
  void load(readMapGrid, gridResult)
  void load(readMapPointCloud, cloudResult)
}, { immediate: true })

const message = computed(() => {
  if (mappingPreview.value) return ''
  if (!activeMapId.value) return props.catalogError || '正在读取机器人活动地图…'
  if (assetErrors.value.length) return assetErrors.value.join(' · ')
  if (rasterView.value) return gridResult.value ? '' : '正在读取活动地图的栅格…'
  if (!gridResult.value && !cloudResult.value) return '正在读取活动地图的栅格与点云…'
  if (!gridResult.value) return '正在读取活动地图的栅格…'
  return cloudResult.value ? '' : '正在读取活动地图的点云…'
})

function clearDraftOnPick(event) {
  if (posePicking.value && event.button === 0 && !event.altKey && event.target instanceof HTMLCanvasElement) {
    emit('pose-picked', null)
  }
}

function readHeightLimit(event, previous) {
  const input = event.currentTarget
  if (input.validity.valid && Number.isFinite(input.valueAsNumber)) return input.valueAsNumber
  input.value = previous
  return previous
}
</script>

<template>
  <article class="panel map-panel" aria-labelledby="live-cloud-heading">
    <header class="map-header">
      <div class="map-heading">
        <component :is="rasterView ? Map : Layers3" :size="21" aria-hidden="true" />
        <div><h2 id="live-cloud-heading">{{ rasterView ? '实机二维栅格地图' : '三维点云与导航场景' }}</h2>
          <div class="map-meta">
            <template v-if="mappingPreview">{{ mappingName ? `${mappingName} · ` : '' }}建图中<span v-if="mappingCoordinates || scan"> · {{ mappingCoordinates ? '建图坐标' : '雷达视角' }}</span></template>
            <template v-else>
              <span v-if="activeMapId">{{ activeMapId }} · </span>实机活动地图
              <span v-if="viewRaster"> · {{ viewMap.widthCells }} × {{ viewMap.heightCells }} 格</span>
              <span v-if="displayMapPoints"> · 10 cm 体素 · {{ (displayMapPoints.length / 3).toLocaleString('zh-CN') }} 点</span>
            </template>
          </div>
        </div>
      </div>
      <div class="map-actions" aria-label="实机地图视角">
        <span class="map-state" role="status"><span class="light" :class="{ online: poseOnMap }"></span>{{ mappingPreview ? poseOnMap ? '/SLAM_ODOM 已同步' : '等待建图位姿' : poseOnMap ? '/ODOM 已同步' : '等待活动地图位姿' }}</span>
        <button class="button view-button" type="button" :disabled="!poseOnMap || posePicking" :aria-pressed="following" @click="stage?.follow()"><Focus :size="14" />跟随</button>
        <button v-if="!rasterView" class="button view-button" type="button" :disabled="!ready" :aria-pressed="top" @click="stage?.top()"><Compass :size="14" />Z 轴俯视</button>
        <button class="button view-button" type="button" :disabled="!ready" @click="stage?.reset()"><RotateCcw :size="14" />重置视图</button>
      </div>
    </header>
    <div class="viewport" :class="rasterView ? 'viewport--raster' : 'viewport--scene'" @pointerdown.capture="clearDraftOnPick">
      <component :is="rasterView ? OccupancyStage : PointCloudStage" v-if="ready" ref="stage"
        v-bind="rasterView ? { smoothFollow: true, sceneStyle: true, requirePoseDrag: true, followMode: rasterFollow } : { spatialPose: true, cloudStyle, scanPoints: displayScanPoints, scanPointSize }"
        :map="viewMap" :points="displayMapPoints" :raster="viewRaster" :pose="poseOnMap" :layers="renderLayers" :route="viewRoute"
        :picking="posePicking" :draft-pose="posePicking ? draftPose : null" @pose-picked="emit('pose-picked', $event)"
        :appearance="appearance" @cursor="cursor = $event" @following="updateFollowing" @top-view="top = $event" />
      <div v-if="message" class="map-asset-notice" role="status">
        {{ message }} <button v-if="assetErrors.length" class="button" type="button" @click="reload++">重试</button>
      </div>
      <div v-if="posePicking && ready" class="pose-tag" role="status">
        <Crosshair :size="14" /><span>按下选择机器狗位置，拖向机头朝向后松开</span>
      </div>
      <div v-if="ready" class="map-scene-footer">
        <div class="map-layer-controls">
          <LayerCheckboxes :items="layerItems" :layers="renderLayers" :locked-layer="posePicking ? 'plan' : undefined"
            @change="(id, enabled) => selectedLayers[id] = enabled" />
          <div v-if="scanEnabled || clipTop" class="cloud-display-options">
            <label v-if="clipTop">
              Z 上限（米） <input type="number" step="0.1" required :value="heightLimit" @change="heightLimit = readHeightLimit($event, heightLimit)">
            </label>
            <template v-if="scanEnabled">
              <select v-if="!mappingPreview" v-model="scanSource" aria-label="实时点云来源">
                <option value="lidar">/LIDAR/POINTS</option>
                <option value="aligned">/ALIGNED_POINTS</option>
              </select>
              <span v-if="mappingPreview && mappingPoints" class="scan-topic" :style="{color: scanColor}">
                <template v-if="scan?.frame === 'mapping'">{{ scan.topic }} · 本帧 {{ (scan.points.length / 3).toLocaleString('zh-CN') }} 点 · </template>
                累计 {{ ((displayScanPoints?.length ?? 0) / 3).toLocaleString('zh-CN') }} 点 · 上限 {{ mappingPointLimit.toLocaleString('zh-CN') }} 点
              </span>
              <span v-else-if="scan && (!mappingPreview || !mappingCoordinates)" class="scan-topic" :style="{color: scanColor}">实时 · {{ mappingPreview ? `${scan.topic} · ` : '' }}{{ ((displayScanPoints?.length ?? 0) / 3).toLocaleString('zh-CN') }} 点</span>
              <span v-else role="status">{{ mappingCoordinates ? '等待建图点云…' : scanStatus || '等待与活动地图对齐的实时点云…' }}</span>
              <label class="layer-choice"><input v-model="hideGround" type="checkbox">去地面</label>
              <label v-if="hideGround">
                Z 下限（米） <input type="number" step="0.01" required :value="groundLimit"
                  @change="groundLimit = readHeightLimit($event, groundLimit)">
              </label>
              <label>
                实时点大小 <input v-model.number="scanPointSize" type="range" min="1" max="10" step="0.5"
                  :aria-valuetext="scanPointSize + ' 像素'"> <span>{{ scanPointSize }} px</span>
              </label>
              <span v-if="hideGround && clipTop && groundLimit > heightLimit" role="status">Z 下限高于上限</span>
            </template>
          </div>
          <div v-if="route?.length && renderLayers.route" class="patrol-legend" role="status" aria-label="巡检路线进度">
            <span :style="{color: patrolColors.routeVisited}"><i />已走 {{ visitedCount }}</span>
            <span :style="{color: patrolColors.route}"><i class="pending" />待走 {{ route.length - visitedCount }}</span>
          </div>
        </div>
        <SceneCoordinates :pose="poseOnMap" :cursor="cursor" />
      </div>
      <WorkbenchSceneOverlays v-if="!rasterView" v-model:minimap-open="minimapOpen" v-model:camera-open="cameraOpen"
        v-model:camera-enlarged="cameraEnlarged" :show-minimap="Boolean(viewRaster)" :map="viewMap"
        :raster="viewRaster" :pose="poseOnMap" :route="viewRoute" :appearance="appearance"
        :camera-connected="cameras.length > 0" :camera-sources="cameras" />
    </div>
  </article>
</template>

<style scoped>
.map-asset-notice .button { pointer-events: auto; }
.patrol-legend { display: flex; flex-wrap: wrap; gap: 6px 12px; font-size: .75rem; }
.patrol-legend span { display: inline-flex; align-items: center; gap: 5px; }
.patrol-legend i { width: 14px; border-top: 2px solid currentColor; }
.patrol-legend i.pending { border-top-style: dashed; }
.cloud-display-options { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 10px; color: var(--muted); font-size: .75rem; }
.cloud-display-options label { display: inline-flex; align-items: center; gap: 5px; }
.cloud-display-options :is(input[type='number'], select) { padding: 2px 4px; border: 1px solid var(--field-line); border-radius: 4px; background: var(--field); color: var(--text); pointer-events: auto; }
.cloud-display-options input[type='number'] { width: 5em; }
.cloud-display-options input[type='range'] { width: 6.5em; margin: 0; accent-color: var(--accent); pointer-events: auto; }
.scan-topic { font-family: var(--mono); }
</style>
