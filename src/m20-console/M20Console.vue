<script setup>
import { computed, inject, onActivated, onDeactivated, ref, watch } from 'vue'
import { consoleKey } from './store'
import { gatewayStatus } from './deviceDiagnostics'
import { m20Sections } from './sections.js'
import { useSettingsDrafts } from './useSettingsDrafts'
import ConfigurationFeedback from './ConfigurationFeedback.vue'
import ConsolePage from './ConsolePage.vue'
import DashboardPage from './DashboardPage.vue'
import DirectFeedback from './DirectFeedback.vue'
import InspectionStatusBar from './InspectionStatusBar.vue'
import OperatorSettings from './OperatorSettings.vue'
import PersonnelPage from './PersonnelPage.vue'
import QuickStop from './QuickStop.vue'
import SettingsReview from './SettingsReview.vue'
import './style.css'
import './themes.css'
import './mapWorkspace.css'
import './editor.css'

const props = defineProps({
  section: { type: String, default: 'overview' },
  from: String, to: String, metric: String, href: String, restorePage: Number, recordEntry: Number,
  routeId: String, editRoutes: Boolean, focusDock: Boolean, requestedMode: String,
  panel: String, conflict: String, theme: { type: String, default: 'ocean' },
  mapCatalog: Object, mapCatalogError: String, refreshCatalog: Function, catalogReadAt: Number,
})
const emit = defineEmits(['navigate', 'range-applied', 'access-lost'])
const active = ref(true)
const businessPage = ref(null)
const personnelPage = ref(null)
const devicePage = ref(null)
const store = inject(consoleKey)
const drafts = useSettingsDrafts()
const settingsPage = computed(() => props.section === 'rfid' || props.section === 'settings')
const historyPage = computed(() => props.section === 'records' || props.section === 'alerts')
const reviewPage = computed(() => historyPage.value || props.section === 'robots')
const displayNow = ref()
// A stalled read must not freeze the display clock. Never drive control checks or polling with it.
watch(() => active.value && reviewPage.value, (enabled, _, cleanup) => {
  displayNow.value = enabled ? Date.now() : undefined
  if (!enabled) return
  const timer = window.setInterval(() => { displayNow.value = Date.now() }, 1000)
  cleanup(() => window.clearInterval(timer))
}, { immediate: true })
const manualRefresh = ref(false)
async function refreshDevices() {
  if (manualRefresh.value) return
  manualRefresh.value = true
  try { await store.refresh() }
  finally { manualRefresh.value = false }
}
let identity
function onIdentity(username) {
  if (identity !== undefined && username !== identity) {
    store.invalidateSettingsChecks()
    drafts.clear()
  }
  identity = username
}
function showResults() {
  const results = devicePage.value?.querySelector('#rfid-results')
  results?.focus({ preventScroll: true })
  results?.scrollIntoView({ block: 'nearest' })
}
const page = computed(() => Object.hasOwn(m20Sections, props.section) ? m20Sections[props.section] : m20Sections.overview)
const gateway = computed(() => {
  if (reviewPage.value) return gatewayStatus(store.health, displayNow.value ?? Date.now())
  const online = !store.health.stale && store.health.data?.status === 'UP'
  return {
    online, label: store.health.loading ? '连接中' : online ? '服务已连接' : '服务未连接',
    mode: online && store.health.data?.mode,
  }
})
onActivated(() => { active.value = true })
onDeactivated(() => { active.value = false })
function canLeave(target) {
  if (!active.value) return true
  if (page.value.page === 'personnel') return personnelPage.value?.canLeave(target) ?? true
  return businessPage.value?.canLeave() ?? true
}
defineExpose({ canLeave })
</script>

<template>
  <div class="m20-console" :data-section="section" :class="{ 'settings-page': settingsPage, 'review-page': reviewPage }">
    <div class="app-shell" :data-theme="theme">
      <header class="topbar console-toolbar">
        <h2 v-if="section === 'overview' || reviewPage" class="console-section-title">{{ page.title }}</h2>
        <strong v-else-if="section !== 'personnel'" class="console-section-title">{{ page.title }}</strong>
        <div class="connection" role="status">
          <span class="connection-dot" :class="{ online: gateway.online }"></span>
          <span>{{ gateway.label }}</span>
          <span v-if="gateway.mode" class="tag">{{ gateway.mode }}</span>
        </div>
        <button v-if="section === 'maps'" data-testid="map-refresh" :disabled="businessPage?.refreshingMaps"
          @click="businessPage?.refreshReadings()">刷新地图与状态</button>
        <button v-else-if="reviewPage" type="button" data-testid="device-refresh" :aria-busy="manualRefresh"
          :disabled="manualRefresh" @click="refreshDevices">{{ manualRefresh ? '正在刷新' : '刷新设备状态' }}</button>
        <button v-else :disabled="store.refreshing" @click="store.refresh()">{{ section === 'rfid' ? '刷新读卡状态' : '刷新状态' }}</button>
        <QuickStop />
      </header>
      <DirectFeedback />
      <ConfigurationFeedback />
      <SettingsReview v-if="historyPage && active" kind="sensors" :now="displayNow" @review="id => emit('navigate', id)" />
      <div class="console-content" v-if="active">
        <DashboardPage v-if="page.page === 'dashboard'" :view="page.view" :key="section === 'records' ? recordEntry : 'summary'"
          :restore-page="restorePage" @access-lost="emit('access-lost')"
          :from="from" :to="to" :metric="metric" :href="href"
          @navigate="(id, options) => emit('navigate', id, options)" @range-applied="emit('range-applied', $event)" />
        <PersonnelPage v-else-if="page.page === 'personnel'" ref="personnelPage" @back="emit('navigate', 'workbench')" @identity="onIdentity" />
        <div v-else-if="page.page === 'settings'" :key="page.view" ref="devicePage" class="console-device-page">
          <OperatorSettings :kind="page.view" :now="displayNow" @identity="onIdentity"
            @preview="emit('navigate', 'video', { focus: 'detection' })"
            @personnel="emit('navigate', 'personnel')" @review="id => emit('navigate', id)" />
        </div>
        <ConsolePage v-else ref="businessPage" :key="page.view" :view="page.view"
          :requested-route-id="routeId" :edit-routes="editRoutes" :focus-dock="focusDock"
          :requested-mode="requestedMode" :requested-panel="panel" :conflict="conflict"
          :map-catalog="mapCatalog" :map-catalog-error="mapCatalogError" :refresh-catalog="refreshCatalog"
          :catalog-read-at="catalogReadAt" @navigate="(id, options) => emit('navigate', id, options)" />
      </div>
      <InspectionStatusBar :section="section" :now="displayNow"
        :compact="reviewPage || settingsPage || ['overview', 'maps', 'tasks', 'personnel'].includes(section)"
        :alerts-only="reviewPage || settingsPage || ['maps', 'tasks', 'personnel'].includes(section)"
        :settings-section="settingsPage ? section : undefined" @results="showResults" />
    </div>
  </div>
</template>

<style scoped>
.m20-console > .app-shell {
  height: var(--m20-console-height, max(660px, calc(100dvh - var(--app-header, 56px) - 50px)));
  min-height: 0;
}
.console-toolbar { justify-content: flex-start; flex-wrap: wrap; height: auto; padding: 6px 12px; }
.console-section-title { color: var(--ui-text); margin-inline-end: auto; padding-inline-end: 8px; font-size: 16px; }
h2.console-section-title { margin-block: 0; font-size: 20px; line-height: 1.4; }
.console-toolbar .connection { margin-right: 0; }
.m20-console[data-section="personnel"] .connection { margin-inline: 0 auto; }
.console-content { flex: 1; position: relative; min-height: 0; min-width: 0; overflow: hidden; }
.console-device-page { height: 100%; overflow: auto; padding: clamp(10px, 2vw, 24px); }
.review-page > .app-shell { min-height: 0; overflow-y: auto; }
.review-page .console-content { min-height: 220px; }
.review-page .console-toolbar { flex-shrink: 0; }
.review-page [data-testid="device-refresh"] { min-width: 8.5em; }
.review-page .console-device-page { padding: clamp(10px, 1.6vw, 22px); }
.review-page .app-shell > :deep(aside.review) {
  display: flex; align-items: center; flex-wrap: wrap; gap: 4px 12px;
  flex: none; padding: 6px 12px; border-radius: 0;
}
.review-page .app-shell > :deep(aside.review button) { margin: 0; }
.settings-page > .app-shell { overflow-y: auto; }
.settings-page .console-content { min-height: 230px; }
.settings-page .console-device-page { padding: clamp(10px, 1.6vw, 22px); }
.settings-page .console-toolbar { flex-shrink: 0; }
@media(max-width: 700px) {
  .console-section-title { flex-basis: 100%; }
  .console-toolbar { gap: 5px; }
  .m20-console > .app-shell { min-height: 810px; }
  .m20-console:is(.settings-page,.review-page) > .app-shell { height: var(--m20-console-height); min-height: 0; }
  .m20-console:is([data-section="overview"],[data-section="maps"],[data-section="tasks"],[data-section="personnel"]) > .app-shell {
    height: calc(100dvh - var(--app-header, 48px));
    min-height: 580px;
    overflow-y: auto;
  }
  .m20-console:is([data-section="overview"],[data-section="maps"],[data-section="tasks"],[data-section="personnel"]) .console-content { min-height: 240px; }
}
@media(max-width: 660px) {
  .review-page .console-toolbar .connection {
    gap: 3px 6px;
    flex-wrap: wrap;
    justify-content: flex-end;
    max-width: 155px;
    font-size: 12px;
  }
  .review-page .console-toolbar .connection .tag { display: inline-block; padding: 1px 5px; }
}
@media(max-width: 540px) {
  .m20-console:is([data-section="maps"],[data-section="tasks"],.settings-page,.review-page) .console-toolbar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .m20-console:is([data-section="maps"],[data-section="tasks"],.settings-page,.review-page) .console-toolbar .connection {
    justify-self: end;
  }
  .review-page .console-toolbar { padding-inline: 9px; }
  .review-page .console-section-title { font-size: 17px; padding-inline-end: 0; }
  .review-page [data-testid="device-refresh"] { min-width: 0; padding-inline: 3px; }
  .review-page .console-toolbar :deep(.stop-feedback) {
    width: min(340px, calc(100vw - var(--rail-size, 0px) - 24px));
  }
}
</style>
