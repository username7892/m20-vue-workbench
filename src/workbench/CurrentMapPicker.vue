<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, useId, watch } from 'vue'
import { createConsoleStore } from '../m20-console/store'
import { request } from '../m20-console/api'
import type { RelocationPose } from '../m20-console/mapPose'
import type { MapMetadata } from '../m20-console/types'
import type { WorkbenchMapCatalog } from './useWorkbenchMapCatalog'
import { routesForMap } from '../m20-console/routeMaps'
import { useWorkbenchPatrol, type PatrolSnapshot } from './useWorkbenchPatrol'
import type { WorkbenchOdometry } from './useWorkbenchOdometry'

const props = defineProps<{ catalog: WorkbenchMapCatalog | null; catalogError: string; refreshCatalog: () => Promise<void>; lastPatrol: PatrolSnapshot | null; odometry: WorkbenchOdometry | null }>()
const emit = defineEmits<{ 'switching-change': [switching: boolean]; 'patrol-change': [snapshot: PatrolSnapshot | null] }>()
const store = createConsoleStore({mapControlsOnly: true})
const target = ref('')
const statusId = useId()
const completed = ref('')
const relocating = ref(false)
const status = store.directOperation
const mappingNameKey = 'm20-workbench-mapping-name'
interface MappingRequest { name: string; existing: string[] }
const mappingRequest = ref<MappingRequest | null>(null)
try {
  const saved = JSON.parse(sessionStorage.getItem(mappingNameKey) || 'null')
  if (typeof saved?.name === 'string' && Array.isArray(saved.existing)) mappingRequest.value = saved
} catch { /* 当前会话仍可建图。 */ }
const mappingName = computed(() => mappingRequest.value?.name ?? '')
const mappingOperation = ref<'START' | 'SAVE' | null>(null)
const mappingMessage = ref('')
const mappingError = ref('')
const refreshingMapStatus = ref(false)
const relocationStatus = computed(() => relocating.value ? status : null)
const gosMaps = computed(() => new Set(store.maps.data?.map(map => map.id)))
const available = computed(() => props.catalog?.maps ?? [])
const activeId = computed(() => props.catalog?.activeId ?? '')
const task = computed(() => store.task.stale ? null : store.task.data)
const mapping = computed(() => !store.mapSession.stale && store.mapSession.data?.mapping === true)
const mappingSettled = computed(() => !store.mapSession.stale && store.mapSession.data?.mapping === false)
const readingControlState = computed(() => [store.health, store.robot, store.task, store.mapSession].some(resource => resource.loading))
const savedName = computed(() => {
  const started = mappingRequest.value
  if (!started || !mappingSettled.value || props.catalogError) return ''
  const prefix = `${started.name}-`
  const matches = available.value.filter(id => !started.existing.includes(id) && gosMaps.value.has(id)
    && (id === started.name || id.startsWith(prefix) && /^\d{8}-\d{6}$/.test(id.slice(prefix.length))))
  return matches.includes(activeId.value) ? activeId.value : matches.length === 1 ? matches[0]! : ''
})
const startMappingBlock = computed(() => mappingOperation.value || target.value ? '正在执行地图操作'
  : readingControlState.value ? '正在读取机器人和任务状态'
  : store.mapOperationBlock('START') || props.catalogError || (!props.catalog ? '正在读取地图目录' : ''))
const stopMappingBlock = computed(() => mappingOperation.value || target.value ? '正在执行地图操作'
  : readingControlState.value ? '正在读取机器人和任务状态'
  : store.mapOperationBlock('SAVE') || (!mapping.value ? '当前未处于建图状态' : ''))
const mappingControls = computed(() => ({ name: mappingName.value, pending: mappingOperation.value || Boolean(target.value),
  refreshing: refreshingMapStatus.value, known: !store.mapSession.stale && typeof store.mapSession.data?.mapping === 'boolean',
  startBlock: startMappingBlock.value, stopBlock: stopMappingBlock.value,
  applyName: savedName.value,
  applyBlock: savedName.value ? store.mapOperationBlock('SWITCH', savedName.value) : '',
  message: completed.value || mappingMessage.value,
  error: mappingError.value || (relocating.value ? '' : status.error), uncertain: status.uncertain, canRelease: store.canReleaseDirect() }))
const mapRoutes = computed(() => store.routes.stale || store.routeMaps.stale ? []
  : routesForMap(store.routes.data, store.routeMaps.data, activeId.value))
const routeStatus = computed(() => store.routes.error || store.routeMaps.error || (store.routes.loading || store.routeMaps.loading ? '正在读取路线…' : ''))
const patrol = reactive(useWorkbenchPatrol(store, {
  activeId, routes: mapRoutes, blocked: () => Boolean(props.catalogError || target.value), refresh: props.refreshCatalog, pose: () => props.odometry,
}, props.lastPatrol))
watch(() => patrol.snapshot, value => emit('patrol-change', value))
async function relocate(pose: RelocationPose, map: MapMetadata) {
  if (props.catalogError || target.value || pose.mapId !== activeId.value) return false
  relocating.value = true
  return store.relocate(pose, true, map)
}
defineExpose({ task, patrol, mapping, mappingControls, startMapping, stopMapping, applySavedMap, refreshMapStatus, release,
  mapRoutes, routeStatus, relocationStatus, relocateBlock: store.relocateBlock, relocate })
const guard = computed(() => {
  if (target.value) return `等待机器狗确认活动地图 ${target.value}…`
  if (props.catalogError) return props.catalogError
  if (!props.catalog) return '正在读取 106 的地图目录'
  if (readingControlState.value) return '正在读取机器人和任务状态'
  const reason = store.directBlock()
  if (reason) return reason
  if (store.maps.stale) return store.maps.error || '正在读取 GOS 的地图列表'
  const candidate = available.value.find(id => id !== activeId.value && gosMaps.value.has(id))
  return candidate ? store.mapOperationBlock('SWITCH', candidate) : '等待 GOS 同步可切换的地图'
})

onMounted(store.start)
onBeforeUnmount(() => {
  store.stop()
  emit('switching-change', false)
})

watch([activeId, target, () => status.pending], ([active, requested, pending]) => {
  if (requested && active === requested && !pending && !status.error) {
    completed.value = `机器人已报告 ${requested} 为活动地图`
    target.value = ''
  }
})
watch(() => Boolean(target.value), switching => emit('switching-change', switching), {flush: 'sync'})

async function switchMap(event: Event) {
  const select = event.currentTarget as HTMLSelectElement
  const id = select.value
  select.value = activeId.value
  await applyMap(id)
}

async function applyMap(id: string, reapply = false) {
  if (!id || (!reapply && id === activeId.value) || props.catalogError || target.value || !available.value.includes(id)
    || store.mapOperationBlock('SWITCH', id)) return
  if (!window.confirm(`将机器人切换到「${id}」并重启定位服务？`)) return
  completed.value = ''
  relocating.value = false
  target.value = id
  const accepted = await store.mapOperation('SWITCH', id)
  await props.refreshCatalog()
  if (status.error && !status.uncertain) target.value = ''
  return accepted === true
}

function rememberMapping(requested: MappingRequest | null) {
  mappingRequest.value = requested
  try { sessionStorage.setItem(mappingNameKey, JSON.stringify(requested)) } catch { /* 当前会话继续使用。 */ }
}

async function startMapping(name: string) {
  if (startMappingBlock.value) return false
  completed.value = ''
  mappingError.value = ''
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,111}$/.test(name) || name === 'active' || available.value.includes(name) || gosMaps.value.has(name)) {
    mappingError.value = '地图名称须为 1–112 位字母数字，可含 . _ -，且不能与现有或保留名称重复。'
    return false
  }
  if (!window.confirm(`开始采集地图「${name}」？`)) return false
  mappingOperation.value = 'START'
  mappingMessage.value = ''
  relocating.value = false
  try {
    const ready = await request<{ ready: boolean }>('/api/workbench/mapping-ready')
    if (ready?.ready !== true) throw new Error('106 的命名建图权限未就绪')
    if (store.mapOperationBlock('START') || target.value) throw new Error('机器人控制状态已变化，请重新核对后开始建图')
    rememberMapping({ name, existing: [...new Set([...available.value, ...gosMaps.value])] })
    const accepted = await store.mapOperation('START', undefined, name)
    if (!accepted && !status.uncertain) rememberMapping(null)
    return accepted === true
  } catch (error) {
    mappingError.value = error instanceof Error ? error.message : String(error)
    return false
  } finally { mappingOperation.value = null }
}

async function stopMapping() {
  if (stopMappingBlock.value || !window.confirm('停止建图并保存采集结果？')) return
  mappingOperation.value = 'SAVE'
  mappingMessage.value = ''
  mappingError.value = ''
  relocating.value = false
  try {
    const accepted = await store.mapOperation('SAVE')
    await props.refreshCatalog()
    if (accepted) mappingMessage.value = mappingName.value
      ? '采集已保存。设备生成的地图同步后可以激活。'
      : '采集已保存。请在「当前地图」中选择要激活的地图。'
  } finally { mappingOperation.value = null }
}

async function applySavedMap() {
  if (await applyMap(savedName.value, true)) rememberMapping(null)
}

function release() {
  if (store.releaseDirect(window.confirm('已在设备侧核对上次操作和当前活动地图？'))) target.value = ''
}

async function refreshMapStatus() {
  if (refreshingMapStatus.value) return
  refreshingMapStatus.value = true
  try { await Promise.all([store.refresh(), props.refreshCatalog()]) }
  finally { refreshingMapStatus.value = false }
}
</script>

<template>
  <section class="current-map" aria-label="当前地图" tabindex="-1">
    <label>当前地图
    <select aria-label="当前地图" :value="activeId" :disabled="!!guard" :title="guard || undefined" :aria-describedby="guard || completed ? statusId : undefined"
      @change="switchMap">
      <option v-if="!activeId" value="" disabled>{{ catalog ? '未识别活动地图' : '正在读取地图目录' }}</option>
      <option v-for="id in available" :key="id" :value="id" :disabled="id !== activeId && !gosMaps.has(id)">
        {{ id }}{{ id === activeId ? ' · 当前' : gosMaps.has(id) ? '' : ' · GOS 未同步' }}
      </option>
    </select>
    </label>
    <p v-if="status.pending && target" :id="statusId" role="status">正在应用 {{ target }} 并重启定位…</p>
    <p v-else-if="guard || completed" :id="statusId" role="status">{{ guard || completed }}</p>
    <p v-if="status.error && !relocating" role="alert">{{ status.error }}</p>
    <button v-if="guard && !status.pending" class="button" type="button" :disabled="refreshingMapStatus" @click="refreshMapStatus">{{ refreshingMapStatus ? '正在刷新地图状态…' : '刷新地图状态' }}</button>
    <button v-if="status.uncertain" class="button" type="button" :disabled="!store.canReleaseDirect()" @click="release">已核对，解除等待</button>
  </section>
</template>

<style scoped>
.current-map { display: grid; gap: 6px; min-width: 0; }
.current-map p { color: var(--muted); overflow-wrap: anywhere; font-size: .74rem; }
</style>
