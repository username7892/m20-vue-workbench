<script setup>
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, provide, ref } from 'vue'
import { consoleKey, createConsoleStore } from './store'
import { createLayoutPreference, layoutKey } from './layout'
import { createThemePreference } from './themes'
import { legacyHref } from './legacy'
import { m20Sections } from './sections.js'
import ConfigurationFeedback from './ConfigurationFeedback.vue'
import ConsolePage from './ConsolePage.vue'
import DashboardPage from './DashboardPage.vue'
import DirectFeedback from './DirectFeedback.vue'
import InspectionStatusBar from './InspectionStatusBar.vue'
import LayoutPicker from './LayoutPicker.vue'
import OperatorSettings from './OperatorSettings.vue'
import PersonnelPage from './PersonnelPage.vue'
import QuickStop from './QuickStop.vue'
import ThemePicker from './ThemePicker.vue'
import './style.css'
import './themes.css'
import './handheld.css'
import './editor.css'

const props = defineProps({ section: { type: String, default: 'overview' }, routeId: String, editRoutes: Boolean, focusDock: Boolean, mapCatalog: Object, mapCatalogError: String })
const emit = defineEmits(['navigate'])
const active = ref(true)

const page = computed(() => Object.hasOwn(m20Sections, props.section) ? m20Sections[props.section] : m20Sections.overview)
const { layout, notice: layoutNotice, select: selectLayout } = createLayoutPreference()
const { theme, notice: themeNotice, select: selectTheme } = createThemePreference()
const store = createConsoleStore()
provide(layoutKey, layout)
provide(consoleKey, store)

onMounted(() => store.start())
onUnmounted(() => store.stop())
onActivated(() => { active.value = true })
onDeactivated(() => { active.value = false })

const connected = computed(() => !store.health.stale && store.health.data?.status === 'UP')
const robotFresh = computed(() => !store.robot.stale && store.robot.data?.reachable && !store.robot.data.stale && store.now - store.robot.updatedAt < 15000)
</script>

<template>
  <div class="m20-console" :data-section="section">
    <div class="app-shell" :data-theme="theme" :data-layout="layout">
      <header class="topbar console-toolbar">
        <strong class="console-section-title">{{ page.title }}</strong>
        <div class="connection" role="status">
          <span class="connection-dot" :class="{ online: connected }"></span>
          <span>{{ store.health.loading ? '连接中' : connected ? '服务已连接' : '服务未连接' }}</span>
          <span v-if="connected && store.health.data?.mode" class="tag">{{ store.health.data.mode }}</span>
        </div>
        <LayoutPicker :model-value="layout" :notice="layoutNotice" @update:model-value="selectLayout" />
        <ThemePicker :model-value="theme" :notice="themeNotice" @update:model-value="selectTheme" />
        <QuickStop />
        <details class="more-menu">
          <summary>更多</summary>
          <button :disabled="store.refreshing" @click="store.refresh()">刷新状态</button>
          <a :href="legacyHref()" target="_blank" rel="noopener">打开原 M20 控制台 ↗</a>
        </details>
      </header>

      <div v-if="layout === 'handheld'" class="handheld-telemetry" aria-label="设备状态">
        <span :data-ready="robotFresh && store.robot.data?.localizationReady">定位 {{ robotFresh ? (store.robot.data?.localizationReady ? '就绪' : '未就绪') : '未知' }}</span>
        <span :data-ready="robotFresh && store.robot.data?.navigationReady">导航 {{ robotFresh ? (store.robot.data?.navigationReady ? '就绪' : '未就绪') : '未知' }}</span>
        <span>电量 {{ robotFresh && Number.isFinite(store.robot.data?.batteryPercent) ? `${store.robot.data.batteryPercent}%` : '—' }}</span>
        <span>任务 {{ store.task.stale ? '未知' : store.task.data?.status || '待命' }}</span>
        <span>地图 {{ store.maps.stale ? '未知' : store.maps.data?.find(map => map.selected)?.id || '未选择' }}</span>
      </div>

      <DirectFeedback />
      <ConfigurationFeedback />
      <div class="console-content" v-if="active">
        <DashboardPage v-if="page.page === 'dashboard'" :view="page.view" />
        <PersonnelPage v-else-if="page.page === 'personnel'" @back="emit('navigate', 'workbench')" />
        <div v-else-if="page.page === 'sensors'" class="console-device-page">
          <OperatorSettings kind="sensors" />
        </div>
        <ConsolePage v-else :view="page.view" :requested-route-id="routeId" :edit-routes="editRoutes" :focus-dock="focusDock"
          :map-catalog="mapCatalog" :map-catalog-error="mapCatalogError" />
      </div>
      <InspectionStatusBar />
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
.console-toolbar .connection { margin-right: 0; }
.console-toolbar .more-menu[open] { min-width: 190px; max-width: 100%; }
.console-content { flex: 1; position: relative; min-height: 0; min-width: 0; overflow: hidden; }
.console-device-page { height: 100%; overflow: auto; padding: 20px; }
.console-device-page > :deep(.operator-settings) { max-width: 720px; margin: 0 auto; }
@media(max-width: 700px) {
  .console-section-title { flex-basis: 100%; }
  .console-toolbar { gap: 5px; }
  .m20-console > .app-shell { min-height: 810px; }
}
</style>
