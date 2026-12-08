<script setup>
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import { Box, Map, RotateCcw } from 'lucide-vue-next'
import OccupancyStage from '../map/OccupancyStage.vue'
import { useLocalMapAssets } from '../map/useLocalMapAssets.js'

const props = defineProps({
  map: Object,
  waypoints: { type: Array, default: () => [] },
  appearance: { type: String, default: 'dark' },
  cloudStyle: { type: String, default: 'current' },
  adjusting: Boolean,
  adjustmentHint: { type: String, default: '' },
  real: Boolean,
  robotRaster: Uint8Array,
  robotCloud: Float32Array,
  robotRasterStatus: String,
  robotCloudStatus: String,
})
const emit = defineEmits(['point-pick', 'point-right-pick'])
const PointCloudStage = defineAsyncComponent(() => import('../map/PointCloudStage.vue'))
const rasterStage = ref(null)
const cloudStage = ref(null)
const cursor = ref(null)
const localMap = computed(() => props.real ? null : props.map)
const local = useLocalMapAssets(localMap, ref('scene'), { loadCatalog: false })
const raster = computed(() => props.real ? props.robotRaster : local.raster.value)
const points = computed(() => props.real ? props.robotCloud : local.points.value)
const rasterStatus = computed(() => props.real ? props.robotRasterStatus : local.rasterStatus.value)
const cloudStatus = computed(() => props.real ? props.robotCloudStatus : local.cloudStatus.value)
const rasterReady = computed(() => props.map && (props.real ? raster.value?.length > 0 : !props.map.archived || raster.value?.length > 0))
const cloudReady = computed(() => props.map && (props.real ? points.value?.length > 0 : !props.map.archived || points.value?.length > 0))
const sceneReady = computed(() => props.real ? rasterReady.value : rasterReady.value || cloudReady.value)
const sceneMessages = computed(() => {
  if (!props.real && !props.map?.archived) return []
  const messages = []
  if (!rasterReady.value) messages.push(rasterStatus.value === 'error' ? '无法读取栅格文件' : '正在加载栅格…')
  if (!cloudReady.value) messages.push(cloudStatus.value === 'error' ? '无法读取点云文件' : cloudStatus.value === 'ready' ? '该地图暂无点云数据' : '正在加载点云…')
  return messages
})
const rasterLayers = { grid: true, plan: true, cloud: false, scan: false, route: true, robot: false, target: false }
const cloudLayers = { grid: true, plan: true, rasterFloor: true, cloud: true, scan: false, route: true, robot: false }

watch(() => props.map?.id, () => { cursor.value = null })
</script>

<template>
  <div class="route-map-picker">
    <section class="route-map-preview" aria-labelledby="route-raster-title">
      <header class="route-map-header">
        <h3 id="route-raster-title"><Map :size="17" aria-hidden="true" />2D 栅格图</h3>
        <button type="button" class="button" :disabled="!rasterReady" aria-label="重置二维地图视角" @click="rasterStage?.reset()">
          <RotateCcw :size="14" aria-hidden="true" />重置
        </button>
      </header>
      <div class="route-map-canvas" :class="{ 'route-map-unselected': !map }">
        <OccupancyStage v-if="rasterReady" ref="rasterStage" :map="map" :route="waypoints" :raster="raster ?? undefined"
          :appearance="appearance" :layers="rasterLayers" :point-picking="!adjusting" :point-adjusting="adjusting"
          @point-picked="emit('point-pick', $event)" @point-right-picked="emit('point-right-pick', $event)" @cursor="cursor = $event" />
        <p v-else-if="!map" class="route-map-message">选择巡检地图后查看栅格</p>
        <p v-else class="route-map-message" role="status">{{ rasterStatus === 'error' ? '无法读取该地图的栅格文件' : '正在加载栅格地图…' }}</p>
      </div>
      <footer class="route-map-footer">
        <span v-if="rasterReady" :class="{ 'route-map-adjust-hint': adjusting }" role="status">
          {{ adjusting ? adjustmentHint : '点击设定点位 · 拖动平移 · 滚轮缩放' }}
        </span>
        <span v-if="cursor" class="route-map-coordinates">X {{ cursor.x.toFixed(2) }} · Y {{ cursor.y.toFixed(2) }} m</span>
      </footer>
    </section>

    <section class="route-map-preview" aria-labelledby="route-cloud-title">
      <header class="route-map-header">
        <h3 id="route-cloud-title"><Box :size="17" aria-hidden="true" />3D 点云图</h3>
        <button type="button" class="button" :disabled="!sceneReady" aria-label="重置三维点云视角" @click="cloudStage?.reset()">
          <RotateCcw :size="14" aria-hidden="true" />重置
        </button>
      </header>
      <div class="route-map-canvas" :class="{ 'route-map-unselected': !map }">
        <PointCloudStage v-if="sceneReady" ref="cloudStage" :map="map" :route="waypoints" :points="points ?? undefined"
          :raster="raster ?? undefined" :appearance="appearance" :cloud-style="cloudStyle" :layers="cloudLayers" emphasize-route />
        <p v-else-if="!map" class="route-map-message">选择巡检地图后查看点云</p>
        <p v-else class="route-map-message" role="status">{{ sceneMessages.join(' · ') }}</p>
      </div>
      <footer class="route-map-footer">
        <span v-if="sceneReady">拖动旋转 · 滚轮缩放</span>
        <span v-if="sceneReady && sceneMessages.length" role="status">{{ sceneMessages.join(' · ') }}</span>
        <span v-else-if="rasterReady && cloudReady">已叠加 2D 栅格</span>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.route-map-picker {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.route-map-preview {
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--panel);
}
.route-map-header, .route-map-footer, .route-map-header h3 {
  display: flex;
  align-items: center;
  gap: 8px;
}
.route-map-header, .route-map-footer {
  justify-content: space-between;
  padding: 8px 12px;
}
.route-map-header {
  border-bottom: 1px solid var(--line);
}
.route-map-header h3 {
  margin: 0;
  font-size: .88rem;
}
.route-map-header h3 svg {
  color: var(--accent);
}
.route-map-footer {
  flex-wrap: wrap;
  min-height: 34px;
  border-top: 1px solid var(--line);
  color: var(--muted);
  font-size: .74rem;
}
.route-map-coordinates {
  font-family: monospace;
}
.route-map-adjust-hint {
  color: var(--accent);
  font-weight: 650;
}
.route-map-canvas {
  display: grid;
  height: clamp(235px, 28vw, 420px);
  background: var(--inset);
}
.route-map-unselected {
  --route-placeholder-line: color-mix(in srgb, var(--line) 48%, transparent);
  background-image: linear-gradient(var(--route-placeholder-line) 1px, transparent 1px),
    linear-gradient(90deg, var(--route-placeholder-line) 1px, transparent 1px);
  background-position: center;
  background-size: 25px 25px;
}
.route-map-message {
  display: grid;
  place-items: center;
  margin: 0;
  padding: 12px;
  color: var(--muted);
  font-size: .85rem;
  text-align: center;
}
@media (max-width: 740px) {
  .route-map-picker {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
