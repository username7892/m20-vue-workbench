<script setup>
import { ref, watch } from 'vue'
import SlamScene3D from '../../pose-demo/components/SlamScene3D.vue'
import SlamMap from '../../pose-demo/components/SlamMap.vue'
import PersonEvidenceCard from '../../pose-demo/features/pose-demo/PersonEvidenceCard.vue'
import PoseStagePanels from '../../pose-demo/features/pose-demo/PoseStagePanels.vue'
import SceneCoordinates from './SceneCoordinates.vue'

defineProps({
  grid: Object,
  cloud: Object,
  pose: Object,
  draftPose: Object,
  picking: Boolean,
  route: Object,
  people: Array,
  phase: String,
  error: String,
  appearance: String,
  cloudStyle: String,
})
defineEmits(['retry', 'pose-picked'])
const minimapOpen = defineModel('minimapOpen', { type: Boolean, required: true })
const cameraOpen = defineModel('cameraOpen', { type: Boolean, required: true })
const cameraEnlarged = defineModel('cameraEnlarged', { type: Boolean, required: true })
const planVisible = defineModel('planVisible', { type: Boolean, required: true })
const minimap = ref(null)

watch([minimap, minimapOpen], ([mapView, open]) => {
  if (open) mapView?.selectViewMode('follow')
}, { flush: 'post' })
</script>

<template>
  <article class="panel replay-scene">
    <SlamScene3D :connected="Boolean(cloud)" :map-data="grid" :global-map-data="cloud"
      :saved-cloud-phase="phase" :map-pose="pose" :inspection-route="route" :people="people"
      :appearance="appearance" :cloud-style="cloudStyle" pose-source="map" :manual-actions="false"
      v-model:plan-visible="planVisible" :is-setting-pose="picking" :draft-pose="draftPose"
      historical-preview enable-person-layer local-pose-picking @initial-pose-set="$emit('pose-picked', $event)">
      <template #stage-coordinates="{ cursor }">
        <SceneCoordinates :pose="pose" :cursor="cursor" />
      </template>
      <template #person-details="{ person, close }">
        <PersonEvidenceCard :key="person.id" :event="person" @close="close" />
      </template>
      <template #stage-overlay="{ width, height, bottomInset }">
        <PoseStagePanels v-model:minimap-open="minimapOpen" v-model:camera-open="cameraOpen"
          v-model:camera-enlarged="cameraEnlarged" :width="width" :height="height" :bottom-inset="bottomInset" fixed-stack>
          <template #minimap>
            <SlamMap ref="minimap" :connected="Boolean(grid)" :map-data="grid" :inspection-route="route"
              pose-source="map" :map-pose="pose" :manual-actions="false" :content-opacity="0.8" view-controls compact />
          </template>
        </PoseStagePanels>
      </template>
    </SlamScene3D>
    <div v-if="phase === 'error'" class="replay-error" role="alert">
      <p>回放加载失败。{{ error }}</p>
      <button type="button" class="button" @click="$emit('retry')">重试</button>
    </div>
  </article>
</template>

<style scoped>
.replay-scene {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  min-height: 410px;
  overflow: hidden;
}

.replay-scene :deep(.scene3d-header) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: var(--header);
  border-bottom: 1px solid var(--line);
}

.replay-scene :deep(.scene3d-title > svg) { color: var(--accent); }

.replay-scene :deep(.scene3d-hint.pose) {
  right: 12px;
  left: auto;
  max-width: calc(100% - max(164px, 25% + 32px));
}

.replay-scene :deep(.scene3d-stage:has(.inspection-route-legend) .scene3d-hint.pose) { top: 44px; }

.replay-error {
  position: absolute;
  z-index: 4;
  inset: 50% auto auto 50%;
  transform: translate(-50%, -50%);
  display: grid;
  justify-items: center;
  gap: 8px;
  width: max-content;
  max-width: calc(100% - 24px);
  padding: 10px;
  border: 1px solid var(--danger-line);
  border-radius: 6px;
  background: var(--danger-surface);
  color: var(--danger);
  font-size: .8rem;
}

@media (max-width: 1090px) {
  .replay-scene :deep(.scene3d-body) { min-height: var(--compact-scene-height); }
}

@media (max-width: 490px) {
  .replay-scene :deep(.scene3d-stage .scene3d-hint.pose),
  .replay-scene :deep(.scene3d-stage:has(.inspection-route-legend) .scene3d-hint.pose) {
    top: auto;
    bottom: calc(var(--scene-footer-inset, 22%) + 4px);
    max-width: calc(100% - 24px);
    padding: 2px 8px;
    font-size: 11px;
    line-height: 1.25;
  }

  .replay-scene :deep(.inspection-route-legend) {
    max-width: calc(100% - 144px);
    flex-wrap: wrap;
    gap: 4px 6px;
  }
}
</style>
