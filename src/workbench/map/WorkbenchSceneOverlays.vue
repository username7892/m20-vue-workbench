<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import PoseStagePanels from '../../pose-demo/features/pose-demo/PoseStagePanels.vue'
import OccupancyStage from './OccupancyStage.vue'

const props = defineProps({
  map: Object,
  pose: Object,
  route: Array,
  raster: Uint8Array,
  appearance: { type: String, default: 'dark' },
  speed: { type: Number, default: 0 },
  cameraConnected: Boolean,
})

const overlay = ref(null)
const minimapOpen = defineModel('minimapOpen', { type: Boolean, required: true })
const cameraOpen = defineModel('cameraOpen', { type: Boolean, required: true })
const cameraEnlarged = defineModel('cameraEnlarged', { type: Boolean, required: true })
const minimap = ref(null)
const following = ref(false)
const followRequested = ref(true)
const stageSize = shallowRef({ width: 0, height: 0, bottomInset: 0 })
const canFollow = computed(() => props.map && Number.isFinite(props.pose?.x) && Number.isFinite(props.pose?.y))
const minimapLayers = { grid: true, plan: true, route: true, robot: true, cloud: false, target: false }
const opacity = 0.8
let observer

function updateFollowing(value) {
  following.value = value
  if (!value && minimapOpen.value && canFollow.value) followRequested.value = false
}

watch(minimapOpen, open => {
  if (open) followRequested.value = true
})

watch([minimap, minimapOpen, canFollow, followRequested], ([mapView, open, available, requested]) => {
  if (!open || !mapView || (requested && !available)) return
  if (following.value !== requested) mapView.follow()
}, { flush: 'post' })

onMounted(() => {
  const stage = overlay.value.parentElement
  const footer = stage.querySelector('.map-scene-footer')
  const update = () => {
    const { width, height, bottom } = stage.getBoundingClientRect()
    const bottomInset = footer ? Math.max(0, bottom - footer.getBoundingClientRect().top) : 0
    const previous = stageSize.value
    if (width !== previous.width || height !== previous.height || bottomInset !== previous.bottomInset) {
      stageSize.value = { width, height, bottomInset }
    }
  }
  observer = new ResizeObserver(update)
  observer.observe(stage)
  if (footer) observer.observe(footer)
  update()
})

onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div
    ref="overlay"
    class="workbench-scene-overlays"
    @pointerdown.stop
    @pointermove.stop
    @pointerup.stop
    @pointercancel.stop
    @click.stop
    @dblclick.stop
    @contextmenu.stop
    @wheel.stop
    @keydown.stop
  >
    <PoseStagePanels
      v-model:minimap-open="minimapOpen"
      v-model:camera-open="cameraOpen"
      v-model:camera-enlarged="cameraEnlarged"
      v-bind="stageSize"
      :camera-connected="cameraConnected"
      :speed="speed"
      :overlay-opacity="opacity"
      fixed-stack
    >
      <template #minimap>
        <div class="workbench-minimap">
          <OccupancyStage
            ref="minimap"
            :map="map"
            :pose="pose"
            :route="route"
            :raster="raster"
            :layers="minimapLayers"
            :appearance="appearance"
            :style="{ opacity }"
            smooth-follow
            @following="updateFollowing"
          />
          <div class="minimap-view-switch" role="group" aria-label="二维地图视角">
            <button type="button" :aria-pressed="followRequested" :disabled="!canFollow" @click="followRequested = true">跟随</button>
            <button type="button" :aria-pressed="!followRequested" @click="followRequested = false">自由</button>
          </div>
        </div>
      </template>
    </PoseStagePanels>
  </div>
</template>

<style scoped>
.workbench-scene-overlays {
  position: absolute;
  z-index: 3;
  top: 12px;
  left: 12px;
  pointer-events: none;
}

.workbench-minimap {
  position: relative;
  width: 100%;
  height: 100%;
}

.workbench-minimap :deep(.occupancy-stage) { min-height: 0; }

.minimap-view-switch {
  position: absolute;
  top: 5px;
  right: 5px;
  display: flex;
  gap: 1px;
  padding: 2px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--panel);
}

.minimap-view-switch button {
  min-height: 21px;
  padding: 1px 6px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--muted);
  font-size: .69rem;
  white-space: nowrap;
  cursor: pointer;
}

.minimap-view-switch button[aria-pressed='true'] {
  background: var(--accent-fill);
  color: var(--accent);
}

.minimap-view-switch button:disabled { cursor: default; }
</style>
