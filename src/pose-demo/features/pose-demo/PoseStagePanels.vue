<script setup>
import { computed, useId } from 'vue'
import { Maximize2, Minimize2 } from 'lucide-vue-next'
import CameraCard from '../../../workbench/CameraCard.vue'
import PoseOverlayPanel from './PoseOverlayPanel.vue'

const props = defineProps({
  width: { type: Number, required: true },
  height: { type: Number, required: true },
  bottomInset: { type: Number, default: 0 },
  cameraConnected: { type: Boolean, default: true },
  cameraSources: { type: Array, default: () => [] },
  speed: { type: Number, default: 0 },
  overlayOpacity: { type: Number, default: 0.8 },
  dockMinimapAtBottom: Boolean,
  fixedStack: Boolean,
})

const minimapOpen = defineModel('minimapOpen', { type: Boolean, default: true })
const cameraOpen = defineModel('cameraOpen', { type: Boolean, default: false })
const cameraEnlarged = defineModel('cameraEnlarged', { type: Boolean, default: false })
const minimapId = useId()
const cameraId = useId()
const minimapSize = computed(() => {
  const preferred = Math.max(132, Math.min(props.width, props.height) / 4)
  if (!props.fixedStack || !props.width) return preferred
  return Math.min(preferred, Math.max(34, props.width - 24))
})

function cameraPanelWidth(hasMinimap) {
  const { width, height, bottomInset } = props
  if (!width || !height) return 132
  const aspect = 16 / 9
  const minimapHeight = hasMinimap ? (minimapOpen.value ? minimapSize.value : 34) : 0
  const bottomDockExtra = hasMinimap && props.dockMinimapAtBottom && minimapOpen.value ? 38 : 0
  const reservedHeight = Math.max(128, bottomInset + 60 + bottomDockExtra)
  const previewHeight = Math.max(0, height - minimapHeight - reservedHeight)
  const areaLimit = width * height / 9
  const maximum = Math.max(0, Math.floor(Math.min(Math.sqrt(areaLimit * aspect), width - 24, previewHeight * aspect)))
  if (cameraEnlarged.value) return maximum
  return Math.floor(Math.min(240, Math.max(174, width * 0.22), maximum * 0.82))
}

</script>

<template>
  <div class="pose-stage-panels">
    <PoseOverlayPanel
      v-if="$slots.minimap"
      v-model:open="minimapOpen" kind="minimap" icon="map" label="小地图" open-label="展开小地图"
      :panel-id="minimapId" :stage-width="width" :stage-height="height" :bottom-inset="bottomInset"
      :dock-at-bottom="dockMinimapAtBottom" :draggable="!fixedStack"
    >
      <section v-show="minimapOpen" :id="minimapId" class="minimap-panel" :style="{ width: `${minimapSize}px` }" aria-label="栅格小地图">
        <slot name="minimap" :open="minimapOpen" :size="minimapSize" />
      </section>
    </PoseOverlayPanel>
    <PoseOverlayPanel
      v-model:open="cameraOpen" kind="camera" icon="camera" label="机载相机" open-label="打开机载相机"
      :panel-id="cameraId" :stage-width="width" :stage-height="height" :bottom-inset="bottomInset"
      :draggable="!fixedStack"
    >
      <CameraCard
        v-show="cameraOpen"
        :id="cameraId"
        class="pose-camera-panel"
        :style="{ width: `${cameraPanelWidth(Boolean($slots.minimap))}px`, '--camera-preview-opacity': overlayOpacity }"
        :connected="cameraOpen && cameraConnected"
        :sources="cameraSources"
        :speed="speed"
        compact
      >
        <template #preview-action>
          <button
            type="button"
            :aria-pressed="cameraEnlarged"
            :aria-label="cameraEnlarged ? '恢复相机画面大小' : '放大相机画面'"
            :title="cameraEnlarged ? '恢复相机画面大小' : '放大相机画面'"
            @click="cameraEnlarged = !cameraEnlarged"
          >
            <component :is="cameraEnlarged ? Minimize2 : Maximize2" :size="15" aria-hidden="true" />
          </button>
        </template>
      </CameraCard>
    </PoseOverlayPanel>
  </div>
</template>

<style scoped>
.pose-stage-panels {
  position: relative;
  display: grid;
  justify-items: start;
  gap: 8px;
}

.pose-stage-panels :deep([data-scene-obstacle]) { pointer-events: auto; }

.minimap-panel {
  aspect-ratio: 1;
  overflow: hidden;
  border: 1px solid var(--border-strong, var(--field-line));
  border-radius: var(--radius-sm, 8px);
}

.minimap-panel, .pose-camera-panel { box-shadow: var(--shadow-card, 0 4px 16px #0004); }
</style>
