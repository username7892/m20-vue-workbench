<template>
  <section class="pose-demo-workspace workspace-body" aria-labelledby="pose-demo-title">
    <header class="pose-demo-toolbar card">
      <div class="demo-title">
        <h1 id="pose-demo-title">离线位姿演示</h1>
        <span class="demo-source">模拟里程计</span>
      </div>

      <div class="demo-controls">
        <label class="demo-select">
          <span>演示地图</span>
          <select :value="activeId" :disabled="!maps.length" @change="selectMap($event.target.value)">
            <option v-if="!activeId" value="" disabled>选择地图</option>
            <option v-for="map in maps" :key="map.id" :value="map.id">{{ map.label }}</option>
          </select>
        </label>
        <button type="button" class="btn btn-connect demo-play" :disabled="!isReady" @click="togglePlayback">
          <span v-if="playing" class="pause-icon" aria-hidden="true"></span>
          <UiIcon v-else name="play" :size="15" />
          {{ playing ? '暂停' : '播放' }}
        </button>
        <button type="button" class="btn btn-secondary" :disabled="!isReady" @click="restart">
          <UiIcon name="refresh" :size="15" />
          重置位姿
        </button>
      </div>

      <dl class="pose-readout" aria-label="模拟位姿">
        <div><dt>X</dt><dd>{{ formatCoordinate(pose?.x) }} <span>m</span></dd></div>
        <div><dt>Y</dt><dd>{{ formatCoordinate(pose?.y) }} <span>m</span></dd></div>
        <div><dt>朝向</dt><dd>{{ heading }}<span>°</span></dd></div>
      </dl>
    </header>

    <div v-if="isReady" :key="activeId" class="pose-demo-views">
      <SlamScene3D
        class="pose-demo-view"
        :connected="Boolean(cloud)"
        :map-data="grid"
        :global-map-data="cloud"
        :inspection-route="inspectionRoute"
        :people="people"
        pose-source="map"
        :map-pose="pose"
        :manual-actions="false"
        historical-preview
        enable-person-layer
      >
        <template #person-details="{ person, close }">
          <PersonEvidenceCard :key="person.id" :event="person" @close="close" />
        </template>
        <template #stage-overlay="{ width, height, bottomInset }">
          <PoseStagePanels
            v-model:minimap-open="minimapOpen"
            v-model:camera-open="cameraOpen"
            v-model:camera-enlarged="cameraEnlarged"
            :width="width" :height="height" :bottom-inset="bottomInset" :overlay-opacity="overlayOpacity"
          >
            <template #minimap>
              <SlamMap
                :connected="Boolean(grid)"
                :map-data="grid"
                :inspection-route="inspectionRoute"
                pose-source="map"
                :map-pose="pose"
                :manual-actions="false"
                :content-opacity="overlayOpacity"
                view-controls
                compact
              />
            </template>
          </PoseStagePanels>
        </template>
      </SlamScene3D>
      <PersonEventsPanel class="pose-demo-events" :events="people" />
    </div>

    <div v-else class="pose-demo-state card" :role="phase === 'error' ? 'alert' : 'status'">
      <div class="demo-state-icon"><UiIcon :name="phase === 'error' ? 'alert' : 'layers'" :size="24" /></div>
      <template v-if="phase === 'error'">
        <strong>演示地图加载失败</strong>
        <p>{{ error || '请重试加载或选择其他演示地图。' }}</p>
        <button type="button" class="btn btn-secondary" @click="retry">
          <UiIcon name="refresh" :size="15" />重试
        </button>
      </template>
      <template v-else-if="phase === 'loading'">
        <strong>正在加载演示地图</strong>
        <p>读取三维点云和二维栅格。</p>
      </template>
      <strong v-else>{{ maps.length ? '请选择演示地图' : '暂无演示地图' }}</strong>
    </div>
  </section>
</template>

<script setup>
import { computed, ref } from 'vue'
import SlamScene3D from '../../components/SlamScene3D.vue'
import SlamMap from '../../components/SlamMap.vue'
import UiIcon from '../../components/UiIcon.vue'
import PersonEvidenceCard from './PersonEvidenceCard.vue'
import PersonEventsPanel from './PersonEventsPanel.vue'
import PoseStagePanels from './PoseStagePanels.vue'
import { usePoseDemo } from './usePoseDemo.js'

const { maps, activeId, grid, cloud, pose, inspectionRoute, people, phase, error, playing, selectMap, togglePlayback, restart } = usePoseDemo()
const isReady = computed(() => phase.value === 'ready' && Boolean(grid.value && cloud.value))
const heading = computed(() => Number.isFinite(pose.value?.yaw) ? (pose.value.yaw * 180 / Math.PI).toFixed(1) : '—')
const minimapOpen = ref(true)
const cameraOpen = ref(false)
const cameraEnlarged = ref(false)
const overlayOpacity = 0.8

function formatCoordinate(value) {
  return Number.isFinite(value) ? value.toFixed(2) : '—'
}

function retry() {
  if (activeId.value) selectMap(activeId.value)
  else window.location.reload()
}
</script>

<style scoped>
.pose-demo-workspace {
  display: flex;
  flex-direction: column;
  min-height: 0;
  gap: 14px;
  padding: 16px;
  overflow: auto;
}

.pose-demo-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 16px;
  padding: 14px 16px;
}

.demo-title {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 5px;
  margin-right: 4px;
}

.demo-title h1 {
  color: var(--text-primary);
  font-size: var(--text-lg);
}

.demo-source {
  color: var(--accent-primary);
  font-size: var(--text-xs);
}

.demo-controls {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px;
}

.demo-select {
  display: grid;
  gap: 5px;
  min-width: min(220px, 100%);
  color: var(--text-secondary);
  font-size: var(--text-xs);
}

.demo-select select {
  min-width: 0;
  min-height: 38px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--bg-secondary);
  color: var(--text-primary);
  font-size: var(--text-sm);
}

.demo-play { min-width: 84px; }

.pause-icon {
  display: block;
  width: 11px;
  height: 12px;
  border-inline: 3px solid currentColor;
}

.pose-readout {
  display: grid;
  grid-template-columns: repeat(3, minmax(72px, auto));
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--bg-soft);
}

.pose-readout > div { padding: 7px 10px; }
.pose-readout > div + div { border-left: 1px solid var(--border-color); }
.pose-readout dt { color: var(--text-muted); font-size: var(--text-xs); }

.pose-readout dd {
  margin-top: 3px;
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.pose-readout dd span { color: var(--text-secondary); font-size: var(--text-xs); }

.pose-demo-views {
  display: grid;
  flex: 1 0 0;
  min-height: 500px;
  grid-template-columns: minmax(0, 1fr) clamp(232px, 21%, 320px);
  gap: 14px;
}

.pose-demo-view { min-width: 0; min-height: 410px; }

.pose-demo-events { min-width: 0; align-self: start; }
.pose-demo-events :deep(.events-list) { max-height: min(22rem, 55dvh); }

.pose-demo-state {
  display: flex;
  min-height: 260px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 24px;
  text-align: center;
}

.demo-state-icon {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  color: var(--accent-primary);
  background: var(--bg-soft);
}

.pose-demo-state p { color: var(--text-secondary); font-size: var(--text-sm); overflow-wrap: anywhere; }

@media (max-width: 880px) {
  .pose-demo-views {
    flex: 1 0 auto;
    min-height: 0;
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 570px) {
  .pose-demo-workspace { padding: 10px; }
  .pose-demo-toolbar { padding: 12px; }
  .demo-controls { flex-basis: 100%; }
  .demo-select { width: 100%; }
  .pose-readout { width: 100%; }
}

@media (max-width: 460px) {
  .pose-demo-view :deep(.inspection-route-legend) {
    max-width: calc(100% - 180px);
    flex-wrap: wrap;
    gap: 4px 6px;
  }
}
</style>
