<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, provide, ref, shallowRef, watch } from 'vue'
import { consoleKey } from './store'
import { createRouteEditor, routeEditorKey } from './routeEditor'
import type { WorkbenchMapCatalog } from '../workbench/useWorkbenchMapCatalog'
import MapWorkspace from './MapWorkspace.vue'
import MapTools from './MapTools.vue'
import { activeReading, selectedReading, useReadingTime, type GridState } from './mapReadings'
import SchedulePanel from './SchedulePanel.vue'
import RouteEditor from './RouteEditor.vue'
import TaskExecution from './TaskExecution.vue'

const props = defineProps<{
  view: string
  requestedRouteId?: string
  editRoutes?: boolean
  focusDock?: boolean
  requestedMode?: string
  requestedPanel?: string
  conflict?: string
  mapCatalog: WorkbenchMapCatalog | null
  mapCatalogError?: string
  refreshCatalog: () => Promise<void>
  catalogReadAt: number
}>()
const emit = defineEmits<{ navigate: [id: string, options?: Record<string, unknown>] }>()
const store = inject(consoleKey)!
const catalog = computed(() => props.mapCatalogError ? null : props.mapCatalog)
const editor = createRouteEditor(store, catalog)
provide(routeEditorKey, editor)
const selected = ref('')
const mapArea = ref<HTMLElement | null>(null)
const panel = computed(() => {
  if (props.view === 'maps') return 'maps'
  if (props.requestedPanel === 'schedule') return 'schedule'
  if (props.requestedPanel === 'routes' || props.editRoutes) return 'routes'
  return 'tasks'
})
const title = { tasks: '任务执行', maps: '地图管理', routes: '路线与点位编辑', schedule: '周期巡检' }
const taskKey = computed(() => JSON.stringify([props.requestedRouteId, props.requestedMode, props.focusDock, props.conflict]))
const withMap = computed(() => panel.value === 'maps' || panel.value === 'routes')
const now = useReadingTime(() => panel.value === 'maps')
const grid = shallowRef<GridState>({ selectedId: '', displayedId: '', phase: 'loading', message: '', signature: '' })
const getActiveReading = (time = Date.now()) => activeReading(store.maps, props.mapCatalog, props.mapCatalogError, props.catalogReadAt, time)
const activeMap = computed(() => getActiveReading(now.value))
const selectedMap = computed(() => selectedReading(store.maps, now.value))
const pendingRefreshes = ref(0)
const refreshingMaps = computed(() => pendingRefreshes.value > 0)
async function refreshReadings() {
  pendingRefreshes.value++
  try {
    await Promise.all([store.refreshFresh(), props.refreshCatalog()])
    now.value = Date.now()
    await nextTick()
  } finally {
    pendingRefreshes.value--
  }
}
watch([panel, () => props.requestedRouteId], () => {
  selected.value = props.requestedRouteId || ''
  editor.state.adding = false
  editor.state.draft = null
  editor.state.dirty = false
}, { immediate: true })
watch([panel, selected, () => store.routes.data, () => store.routeMaps.data], () => {
  if (panel.value !== 'routes' || editor.state.draft || store.routes.stale || store.routeMaps.stale) return
  const route = store.routes.data?.find(item => item.id === selected.value)
  if (route) editor.load(route)
}, { immediate: true })

function canLeave() {
  if (panel.value !== 'routes') return true
  if (editor.state.binding || store.configuration.pending) return false
  return !editor.state.dirty || window.confirm('路线有未保存的修改，确认放弃并离开？')
}
defineExpose({ canLeave, refreshReadings, refreshingMaps })
function back() {
  if (panel.value === 'tasks' || !selected.value) {
    emit('navigate', 'tasks')
  } else {
    emit('navigate', 'm20-tasks', { editorId: selected.value })
  }
}
function focusMap() {
  mapArea.value?.focus({ preventScroll: true })
  mapArea.value?.scrollIntoView({ block: 'nearest' })
}
onBeforeUnmount(() => { editor.state.adding = false })
</script>

<template>
  <div class="business-page" :class="{ 'with-map': withMap, 'map-scene': panel === 'maps' }">
    <div class="business-content">
      <header v-if="panel !== 'maps'" class="business-head">
        <h2>{{ title[panel] }}</h2>
        <button type="button" data-testid="tool-close" @click="back">
          {{ panel === 'tasks' || !selected ? '返回任务列表' : '返回任务执行' }}
        </button>
      </header>
      <div class="business-scroll">
        <p v-if="conflict" class="notice warning" role="alert">{{ conflict }}</p>
        <MapTools v-if="panel === 'maps'" :catalog="catalog" :now="now" :active-reading="activeMap"
          :selected-reading="selectedMap" :grid="grid" :get-active-reading="getActiveReading" :refresh-readings="refreshReadings"
          @open-map="focusMap" @mapping="emit('navigate', 'workbench', { tab: 'mapping' })" @workbench="emit('navigate', 'workbench')" />
        <RouteEditor v-else-if="panel === 'routes'" :map-catalog-error="mapCatalogError"
          @pick="focusMap" @saved="id => selected = id" />
        <SchedulePanel v-else-if="panel === 'schedule'" :active-map-key="catalog?.activeId" :revisions="catalog?.revisions"
          :catalog-read-at="catalogReadAt" :refresh-catalog="refreshCatalog" :conflict="conflict" />
        <TaskExecution v-else :key="taskKey" :catalog="catalog" :catalog-error="mapCatalogError"
          :catalog-read-at="catalogReadAt" :refresh-catalog="refreshCatalog" :conflict="conflict"
          :requested-route-id="requestedRouteId" :requested-mode="requestedMode" :focus-dock="focusDock"
          @navigate="options => emit('navigate', 'm20-tasks', options)" />
      </div>
    </div>
    <div v-if="withMap" ref="mapArea" class="business-map" tabindex="-1">
      <MapWorkspace v-if="panel === 'maps'" :route-mode="false" :now="now" :active-reading="activeMap"
        :selected-reading="selectedMap" :get-active-reading="getActiveReading" :refresh-readings="refreshReadings"
        @grid-state="grid = $event" />
      <MapWorkspace v-else :route-mode="true" />
    </div>
  </div>
</template>
<style scoped>
.business-page { display: grid; height: 100%; grid-template-rows: minmax(0, 1fr); color: var(--ui-text); }
.business-content { display: flex; flex-direction: column; min-height: 0; min-width: 0; }
.business-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 18px; border-bottom: 1px solid var(--ui-line); }
.business-head h2 { margin: 0; font-size: 16px; }
.business-scroll { overflow: auto; min-height: 0; padding: clamp(12px, 1.6vw, 22px); flex: 1; }
.business-scroll :deep(.schedule-panel) { max-width: 760px; margin: 0 auto; }
.with-map { grid-template-columns: clamp(340px, 35%, 480px) minmax(0, 1fr); }
.with-map .business-content { background: var(--ui-surface); border-right: 1px solid var(--ui-line); }
.business-map { overflow: auto; min-width: 0; }
.business-map:focus-visible { outline: 2px solid var(--ui-accent); outline-offset: -3px; }
.business-map :deep(.map-workspace-panel) { min-height: 480px; }
@media(max-width: 980px) {
  .with-map { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(520px, 68vh); overflow: auto; }
  .with-map .business-content { min-height: 400px; max-height: 65vh; border-right: 0; }
  .map-scene { display: block; }
  .map-scene .business-content { max-height: none; min-height: 0; }
  .map-scene .business-scroll { overflow: visible; }
  .map-scene .business-map { height: max(520px, 68vh); }
}
</style>
