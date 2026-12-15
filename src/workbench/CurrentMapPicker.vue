<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, reactive, ref, useId, watch } from 'vue'
import { consoleKey } from '../m20-console/store'
import { request } from '../m20-console/api'
import { routeFeatureBlock } from '../m20-console/patrolReadiness'
import { verified, scheduleReadBlock } from '../m20-console/capabilities'
import type { RelocationPose } from '../m20-console/mapPose'
import type { MapMetadata } from '../m20-console/types'
import type { WorkbenchMapCatalog } from './useWorkbenchMapCatalog'
import { routesForMap } from '../m20-console/routeMaps'
import { useWorkbenchPatrol, type PatrolSnapshot } from './useWorkbenchPatrol'
import type { WorkbenchOdometry } from './useWorkbenchOdometry'
import { applyMapSwitch, mapSwitchRequest, mapSwitchSending, rememberMapSwitch } from './workbenchMapSwitch'

const props = defineProps<{ catalog: WorkbenchMapCatalog | null; catalogError: string; catalogReadAt: number; refreshCatalog: (force?: boolean) => Promise<void>; lastPatrol: PatrolSnapshot | null; odometry: WorkbenchOdometry | null }>()
const emit = defineEmits<{ 'switching-change': [switching: boolean]; 'patrol-change': [snapshot: PatrolSnapshot | null] }>()
const store = inject(consoleKey)!
let disposed = false
const target = computed(() => mapSwitchRequest.value?.id ?? '')
const statusId = useId()
const completed = ref('')
const relocating = ref(false)
const status = store.directOperation
const restoredTarget = store.trackedMapSwitch()
if (restoredTarget && restoredTarget !== target.value) {
  rememberMapSwitch({ id: restoredTarget, requestedAt: Date.now() })
}
const switchTimedOut = ref(false)
const recoveryError = ref('')
watch(mapSwitchRequest, (item, _, onCleanup) => {
  switchTimedOut.value = false
  if (!item) return
  const deadline = item.verificationAt === undefined ? item.requestedAt + 130_000 : item.verificationAt + 15_000
  const delay = deadline - Date.now()
  if (delay <= 0) { switchTimedOut.value = true; return }
  const timer = setTimeout(() => { switchTimedOut.value = true }, delay)
  onCleanup(() => clearTimeout(timer))
}, { immediate: true })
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
const canReviewSwitch = computed(() => Boolean(target.value && switchTimedOut.value && !mapSwitchSending.value && !status.pending))
const switchNotice = computed(() => {
  if (!target.value) return ''
  if (status.pending || mapSwitchSending.value) return `正在应用 ${target.value} 并重启定位…`
  if (switchTimedOut.value) return `未能确认已切换到 ${target.value}。请刷新状态，核对 106 和 GOS 报告的当前地图。`
  return `${mapSwitchRequest.value?.accepted ? '切图请求已接受。' : ''}等待机器狗与 GOS 确认活动地图 ${target.value}…`
})
function verifiedActiveMap() {
  const item = mapSwitchRequest.value
  if (!item || mapSwitchSending.value || props.catalogError || !available.value.includes(activeId.value)
    || !store.canResolveMapSwitch(item.id) || store.mapSession.data?.mapping !== false
    || scheduleReadBlock(store.schedule) || store.schedule.data?.enabled !== false) return ''
  const checkedAfter = item.verificationAt ?? item.requestedAt
  const now = Date.now()
  const isRecent = (time: number) => time >= checkedAfter && now - time < 15000
  if (!isRecent(props.catalogReadAt) || ![store.maps, store.mapSession, store.schedule, store.task].every(resource =>
    !resource.stale && !resource.error && !resource.loading && isRecent(resource.updatedAt))) return ''
  const gosActive = store.maps.data?.filter(map => map.active === true)
  return gosActive?.length === 1 && gosActive[0]?.id === activeId.value ? activeId.value : ''
}
const confirmedMap = computed(verifiedActiveMap)
const savedName = computed(() => {
  const started = mappingRequest.value
  if (!started || !mappingSettled.value || props.catalogError) return ''
  const prefix = `${started.name}-`
  const matches = available.value.filter(id => !started.existing.includes(id) && gosMaps.value.has(id)
    && (id === started.name || id.startsWith(prefix) && /^\d{8}-\d{6}$/.test(id.slice(prefix.length))))
  return matches.includes(activeId.value) ? activeId.value : matches.length === 1 ? matches[0]! : ''
})
const startMappingBlock = computed(() => target.value ? switchNotice.value : mappingOperation.value ? '正在执行地图操作'
  : readingControlState.value ? '正在读取机器人和任务状态'
  : store.mapOperationBlock('START') || props.catalogError || (!props.catalog ? '正在读取地图目录' : ''))
const stopMappingBlock = computed(() => target.value ? switchNotice.value : mappingOperation.value ? '正在执行地图操作'
  : readingControlState.value ? '正在读取机器人和任务状态'
  : store.mapOperationBlock('SAVE') || (!mapping.value ? '当前未处于建图状态' : ''))
const mappingControls = computed(() => ({ name: mappingName.value, pending: mappingOperation.value || Boolean(target.value && !canReviewSwitch.value),
  refreshing: refreshingMapStatus.value, known: !store.mapSession.stale && typeof store.mapSession.data?.mapping === 'boolean',
  startBlock: startMappingBlock.value, stopBlock: stopMappingBlock.value,
  applyName: savedName.value,
  applyBlock: savedName.value ? store.mapOperationBlock('SWITCH', savedName.value) : '',
  message: completed.value || mappingMessage.value,
  error: recoveryError.value || mappingError.value,
  uncertain: canReviewSwitch.value,
  canRelease: canReviewSwitch.value && !refreshingMapStatus.value,
  releaseLabel: '核对并使用当前地图' }))
const revision = computed(() => props.catalog?.revisions?.[activeId.value])
const mapRoutes = computed(() => store.routes.stale || store.routeMaps.stale ? []
  : routesForMap(store.routes.data, store.routeMaps.data, activeId.value, revision.value))
const pendingRoutes = computed(() => {
  if (store.routes.stale || store.routeMaps.stale || !activeId.value || !revision.value) return []
  return store.routes.data?.filter(route => !mapRoutes.value.includes(route)
    && store.routeMaps.data?.some(binding => binding.mapKey === activeId.value && route.id === binding.routeId)) ?? []
})
const reviewRoute = computed(() => pendingRoutes.value.length === 1 ? pendingRoutes.value[0] : null)
const routeStatus = computed(() => {
  if (store.routes.error || store.routeMaps.error) return store.routes.error || store.routeMaps.error
  if (store.routes.loading || store.routeMaps.loading) return '正在读取路线…'
  if (activeId.value && !revision.value) return '地图修订未知，请刷新地图目录'
  const pending = pendingRoutes.value
  if (pending.length) {
    const first = pending[0]
    const count = pending.length > 1 ? '等 ' + pending.length + ' 条路线' : ''
    return ['「' + first.name + '」' + count + '的路线版本或地图修订待核对，请在巡检任务中核对并补绑',
      pending.length === 1 && routeFeatureBlock(first, verified.charge)].filter(Boolean).join('。')
  }
  return ''
})
const patrol = reactive(useWorkbenchPatrol(store, {
  activeId, revision, routes: mapRoutes, blocked: () => Boolean(props.catalogError || target.value || !props.catalogReadAt || Date.now() - props.catalogReadAt > 15000),
  refresh: () => props.refreshCatalog(true),
}, props.lastPatrol))
watch(() => patrol.snapshot, value => emit('patrol-change', value))
async function relocate(pose: RelocationPose, map: MapMetadata) {
  if (props.catalogError || target.value || pose.mapId !== activeId.value) return false
  relocating.value = true
  return store.relocate(pose, true, map)
}
defineExpose({ task, patrol, mapping, mappingControls, startMapping, stopMapping, applySavedMap, refreshMapStatus, release,
  mapRoutes, routeStatus, reviewRoute, relocationStatus, relocateBlock: store.relocateBlock, relocate })
const guard = computed(() => {
  if (target.value) return switchNotice.value
  if (props.catalogError) return props.catalogError
  if (!props.catalog) return '正在读取 106 的地图目录'
  if (readingControlState.value) return '正在读取机器人和任务状态'
  const reason = store.directBlock()
  if (reason) return reason
  if (store.maps.stale) return store.maps.error || '正在读取 GOS 的地图列表'
  const candidate = available.value.find(id => id !== activeId.value && gosMaps.value.has(id))
  return candidate ? store.mapOperationBlock('SWITCH', candidate) : '等待 GOS 同步可切换的地图'
})

onBeforeUnmount(() => {
  disposed = true
  store.invalidateOperations()
  emit('switching-change', false)
})

watch(confirmedMap, id => {
  if (!disposed && id && id === target.value && mapSwitchRequest.value?.accepted) finishMapSwitch(id)
})
watch(() => Boolean(target.value), switching => emit('switching-change', switching), { immediate: true, flush: 'sync' })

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
  recoveryError.value = ''
  relocating.value = false
  try {
    await applyMapSwitch(store, id, reapply)
    if (!disposed && target.value) await refreshMapStatus()
  } catch (error) {
    recoveryError.value = error instanceof Error ? error.message : String(error)
  }
}

function finishMapSwitch(id: string) {
  const item = mapSwitchRequest.value
  if (!item || verifiedActiveMap() !== id || !store.resolveMapSwitch(item.id)) return false
  if (item.activatingSavedMap && item.id === id) rememberMapping(null)
  completed.value = item.id === id ? `106 和 GOS 已确认 ${id} 为活动地图` : `已核对，继续使用当前活动地图 ${id}`
  recoveryError.value = ''
  rememberMapSwitch(null)
  return true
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
  const current = store.beginOperation()
  const initialMap = activeId.value
  mappingOperation.value = 'START'
  mappingMessage.value = ''
  relocating.value = false
  try {
    const ready = await request<{ ready: boolean }>('/api/workbench/mapping-ready')
    if (disposed || !current()) return false
    if (ready?.ready !== true) throw new Error('106 的命名建图权限未就绪')
    await Promise.all([store.refreshFresh(), props.refreshCatalog(true)])
    if (disposed || !current()) return false
    await nextTick()
    if (disposed || !current()) return false
    if (!props.catalog || props.catalogError || initialMap !== activeId.value || store.maps.stale
      || available.value.includes(name) || gosMaps.value.has(name)) throw new Error('地图目录已变化或不可用，请重新确认建图')
    if (store.mapOperationBlock('START') || target.value) throw new Error('机器人控制状态已变化，请重新核对后开始建图')
    rememberMapping({ name, existing: [...new Set([...available.value, ...gosMaps.value])] })
    const accepted = await store.mapOperation('START', undefined, name)
    if (!accepted && !status.uncertain) rememberMapping(null)
    return accepted === true
  } catch (error) {
    if (!disposed && current()) mappingError.value = error instanceof Error ? error.message : String(error)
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
    if (!disposed) await props.refreshCatalog(true)
    if (accepted) mappingMessage.value = mappingName.value
      ? '采集已保存。设备生成的地图同步后可以激活。'
      : '采集已保存。请在「当前地图」中选择要激活的地图。'
  } finally { mappingOperation.value = null }
}

async function applySavedMap() {
  await applyMap(savedName.value, true)
}

async function release() {
  const item = mapSwitchRequest.value
  if (!item || !canReviewSwitch.value || refreshingMapStatus.value) return
  recoveryError.value = ''
  const current = store.beginOperation()
  await refreshMapStatus()
  if (disposed || !current() || mapSwitchRequest.value !== item) return
  const id = confirmedMap.value
  if (!id) {
    recoveryError.value = '请等待 106 和 GOS 报告同一张活动地图，并确认设备无活动任务、建图或周期巡检。'
    return
  }
  if (window.confirm(`106 和 GOS 均报告「${id}」为活动地图，现场核对后以此地图继续？`) && !finishMapSwitch(id)) {
    recoveryError.value = '当前地图状态已过期或已变化，请刷新后重新核对。'
  }
}

async function refreshMapStatus() {
  if (refreshingMapStatus.value) return
  refreshingMapStatus.value = true
  try { await Promise.all([store.refreshFresh(), props.refreshCatalog(true)]); await nextTick() }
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
    <details v-if="activeId" style="overflow-wrap:anywhere;font-size:12px"><summary>完整地图名称</summary>{{ activeId }}</details>
    </label>
    <p v-if="guard || completed" :id="statusId" role="status">{{ guard || completed }}</p>
    <p v-if="recoveryError" role="alert">{{ recoveryError }}</p>
    <button v-if="guard && !status.pending" class="button" type="button" :disabled="refreshingMapStatus" @click="refreshMapStatus">{{ refreshingMapStatus ? '正在刷新地图状态…' : '刷新地图状态' }}</button>
    <button v-if="canReviewSwitch" class="button" type="button" :disabled="refreshingMapStatus" @click="release">核对并使用当前地图</button>
  </section>
</template>

<style scoped>
.current-map { display: grid; gap: 6px; min-width: 0; }
.current-map p { color: var(--muted); overflow-wrap: anywhere; font-size: .74rem; }
</style>
