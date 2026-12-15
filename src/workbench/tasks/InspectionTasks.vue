<script setup>
import { readMapGrid } from '../../m20-console/readMapAssets'
import { outsidePoints, configConflicts } from '../../shared/routeChecks.js'
import OccupancyStage from '../map/OccupancyStage.vue'
import ConfigurationFeedback from '../../m20-console/ConfigurationFeedback.vue'
import { verified } from '../../m20-console/capabilities'
import { routeFeatureBlock } from '../../m20-console/patrolReadiness'
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { ChevronDown, Plus, X } from 'lucide-vue-next'
import { activeReading, useReadingTime } from '../../m20-console/mapReadings'
import { requestId } from '../../m20-console/api'
import InspectionRouteEditor from './InspectionRouteEditor.vue'
import { isSimulationTask } from './useInspectionTasks.js'
import { useRobotInspectionRoutes } from './useRobotInspectionRoutes.js'

const props = defineProps({
  taskStore: { type: Object, required: true },
  robots: { type: Array, required: true },
  maps: { type: Array, required: true },
  appearance: { type: String, default: 'dark' },
  cloudStyle: { type: String, default: 'current' },
  catalogStatus: { type: String, default: 'loading' },
  routeId: { type: String, default: '' },
  active: Boolean,
  connected: Boolean,
  emergency: Boolean,
  real: Boolean,
  mapCatalog: Object,
  mapCatalogError: String,
  catalogReadAt: Number,
  refreshCatalog: Function,
})
const emit = defineEmits(['open-route', 'close-route', 'open-run', 'open-schedule', 'open-advanced', 'emergency'])

const statuses = [
  ['all', '全部任务'], ['pending', '待执行'], ['running', '执行中'],
  ['paused', '已暂停'], ['completed', '已完成'], ['terminated', '已终止'],
]
const statusLabels = { ...Object.fromEntries(statuses), unknown: '状态待核对' }
const columns = ['任务', '机器狗 / 场景', '巡检配置', '状态', '更新时间', '操作']
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

const { tasks, storageError, persist } = props.taskStore
const currentCatalog = computed(() => props.mapCatalogError ? null : props.mapCatalog)
const live = computed(() => props.active && props.real)
const now = useReadingTime(() => live.value)
const robot = useRobotInspectionRoutes(live, currentCatalog, tasks, now)
const simulationTasks = computed(() => tasks.value.filter(isSimulationTask))
const visibleTasks = computed(() => props.real ? robot.tasks.value : simulationTasks.value)
const availableMaps = computed(() => props.real ? (currentCatalog.value?.maps ?? []).map(id => ({ id, label: id, revision: currentCatalog.value?.revisions?.[id] })) : props.maps)
const availableRobots = computed(() => props.real ? [{ id: 'm20', name: 'M20' }] : props.robots)

// The list stays mounted while navigating to real task subpages. While hidden,
// real=false does not mean the user has opened the simulation list.
const defaults = () => ({ search: '', statusFilter: 'all', robotFilter: '', mapFilter: '' })
const realFilters = reactive(defaults())
const simulationFilters = reactive(defaults())
const filters = shallowRef(props.real ? realFilters : simulationFilters)
watch([() => props.active, () => props.real], ([active, real]) => {
  if (active) filters.value = real ? realFilters : simulationFilters
})
const mapPlaceholder = computed(() => {
  const id = filters.value.mapFilter
  if (!props.real || !id) return ''
  if (props.mapCatalogError) return id + '（读取失败）'
  if (!currentCatalog.value || !props.catalogReadAt || now.value - props.catalogReadAt >= 15000) return id + '（核对中）'
  return currentCatalog.value.maps.includes(id) ? '' : id + '（已不可用）'
})
const filterMaps = computed(() => mapPlaceholder.value
  ? availableMaps.value.filter(item => item.id !== filters.value.mapFilter)
  : availableMaps.value)
const missingRobot = computed(() => filters.value.robotFilter && !availableRobots.value.some(item => item.id === filters.value.robotFilter))
const savedId = ref('')
const executionNotice = ref('')
watch(filters, () => {
  savedId.value = ''
  executionNotice.value = ''
}, { deep: true })
const routeEditor = ref(null)
const repairMapId = ref('')
const repairVersion = ref(null)
const dialog = ref(null)
const dialogMode = ref('')
const selectedId = ref('')
const saving = ref(false)
const submissionError = ref('')
let timer = 0
let runVersion = 0
let session = 0

const robotNames = computed(() => Object.fromEntries(availableRobots.value.map(robot => [robot.id, robot.name])))
const selectedTask = computed(() => visibleTasks.value.find(task => task.id === selectedId.value))
const copying = computed(() => props.real && props.routeId.startsWith('copy:'))
const editorTask = computed(() => visibleTasks.value.find(task => task.id === (copying.value ? props.routeId.slice(5) : props.routeId)) ?? null)
const waitingForRoute = computed(() => props.real && props.routeId !== 'new' && (!editorTask.value || editorTask.value.gosRoute)
  && !routeEditor.value && !!robot.error.value)
const canEditRoute = computed(() => props.routeId === 'new' || Boolean(!waitingForRoute.value && editorTask.value && (copying.value || !isInProgress(editorTask.value))))
const runningTask = computed(() => simulationTasks.value.find(task => task.status === 'running'))
const pausedTask = shallowRef(null)
const routeIssue = computed(() => props.real ? robot.problems.value.routes : '')
const bindingIssue = computed(() => props.real ? robot.problems.value.bindings : '')
const originalBinding = computed(() => robot.store.routeMaps.data?.find(b => b.routeId === selectedId.value))
const repairRevision = computed(() => currentCatalog.value?.revisions?.[repairMapId.value])
const preview = shallowRef(null)
const previewError = ref('')
watch([repairMapId, repairRevision, dialogMode], async ([id, revision, mode], _, onCleanup) => {
  preview.value = null
  previewError.value = ''
  if (mode !== 'repair' || !id || !revision) return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  try {
    const grid = await readMapGrid(id, controller.signal)
    if (!controller.signal.aborted) preview.value = { ...grid, revision }
  } catch (error) {
    if (!controller.signal.aborted) previewError.value = error.message
  }
}, { flush: 'sync' })
const previewPoints = computed(() => (selectedTask.value?.gosRoute?.points ?? [])
  .map((p, index) => ({x: p.x, y: p.y, routeIndex: index + 1})))
const repairIssue = computed(() => {
  if (selectedTask.value?.gosRoute?.version !== repairVersion.value) return '路线已更新，请返回任务列表重新核对'
  if (!repairMapId.value) return '请选择原路线对应的地图'
  if (!repairRevision.value) return '目标地图缺少修订号，请刷新目录'
  if (previewError.value) return previewError.value
  if (!preview.value || preview.value.revision !== repairRevision.value || preview.value.map.id !== repairMapId.value)
    return '正在核对目标地图…'
  if (!previewPoints.value.length) return '路线缺少点位'
  const outside = outsidePoints(preview.value.map, previewPoints.value)
  const issues = configConflicts(selectedTask.value.gosRoute.points)
  if (outside.length) issues.unshift(outside.length + ' 个点越界：' + outside.join('、'))
  return issues.join('。')
})
const onMap = computed(() => {
  const mapId = filters.value.mapFilter
  if (routeIssue.value || (mapId && bindingIssue.value && visibleTasks.value.length)) return null
  return mapId ? visibleTasks.value.filter(task => task.mapId === mapId) : visibleTasks.value
})
const bindingSummary = computed(() => {
  if (!live.value || routeIssue.value || bindingIssue.value || !currentCatalog.value || mapPlaceholder.value) return ''
  const rows = matchesSearch.value
  const missing = rows.filter(r => !r.hasBinding).length
  const pending = rows.filter(r => r.hasBinding && r.bindingPending).length
  const passed = rows.length - missing - pending
  const ready = rows.filter(r => !isInProgress(r) && !executionBlock(r, robot.problems.value, currentMap.value)).length
  return '搜索与地图范围内：未绑定 ' + missing + ' · 版本或修订待核对 ' + pending + ' · 绑定一致 ' + passed
    + ' · 参数冲突 ' + rows.filter(r => r.conflicts.length).length
    + ' · 可进入启动检查 ' + (robot.problems.value.task ? '—' : ready)
})
function statusText(status, label = statusLabels[status]) {
  if (!props.real) return label
  return ({all:'全部路线', pending:'当前空闲'})[status] || label
}
const counts = computed(() => {
  const rows = onMap.value && matchesSearch.value
  if (!rows) return {}
  if (rows.some(task => task.statusIssue)) return { all: rows.length }
  const result = Object.fromEntries(statuses.map(([key]) => [key, 0]))
  result.all = rows.length
  for (const task of rows) result[task.status]++
  return result
})
const matchesSearch = computed(() => {
  const { search, robotFilter } = filters.value
  const keyword = search.trim().toLowerCase()
  return (onMap.value ?? []).filter(task =>
    (!robotFilter || task.robotId === robotFilter) &&
    (!keyword || [task.name, bindingIssue.value ? '' : task.scene, task.description, ...task.points.map(pointName)]
      .some(value => typeof value === 'string' && value.toLowerCase().includes(keyword))),
  )
})
const filtered = computed(() => {
  const status = filters.value.statusFilter
  return status === 'all' ? matchesSearch.value : matchesSearch.value.filter(task => task.status === status)
})
const pausedHidden = computed(() => !props.real && pausedTask.value?.status === 'paused'
  && simulationTasks.value.includes(pausedTask.value) && !filtered.value.includes(pausedTask.value))
const incomplete = computed(() => !onMap.value
  || (filters.value.statusFilter !== 'all' && matchesSearch.value.some(task => task.statusIssue))
  || (bindingIssue.value && filters.value.search.trim() && visibleTasks.value.length && !matchesSearch.value.length))
const savedHidden = computed(() => savedId.value && !incomplete.value
  && visibleTasks.value.some(task => task.id === savedId.value) && !filtered.value.some(task => task.id === savedId.value))
const hasFilters = computed(() => {
  const { search, robotFilter, mapFilter, statusFilter } = filters.value
  return Boolean(search || robotFilter || mapFilter || statusFilter !== 'all')
})
const activeMap = (time) => activeReading(robot.store.maps, props.mapCatalog, props.mapCatalogError, props.catalogReadAt, time)
const currentMap = computed(() => live.value ? activeMap(now.value) : null)
const listIssue = computed(() => {
  if (!live.value || routeIssue.value) return routeIssue.value
  if (!visibleTasks.value.length) return ''
  return visibleTasks.value.find(task => task.statusIssue)?.statusIssue || bindingIssue.value || currentMap.value?.reason
})

function executionBlock(task, problems, active) {
  if (!task.gosRoute) return ''
  const statusIssue = problems.task || task.statusIssue
  if (!statusIssue && isInProgress(task)) return ''
  if (robot.store.busy) return '操作处理中，请稍后再试。'
  const problem = problems.routes || statusIssue || problems.bindings
  if (problem) return problem.split(' · ')[0]
  if (task.bindingPending) return task.bindingReason + '，请先核对并补绑所属地图。'
  if (active.reason) return active.reason.split(' · ')[0]
  if (!currentCatalog.value.maps.includes(task.mapId)) return `路线绑定的 ${task.mapId} 已不在地图目录，请核对路线所属地图。`
  if (task.mapId !== active.id) return `路线使用 ${task.mapId}，机器人当前使用 ${active.id}。请核对地图场景。`
  return routeFeatureBlock(task.gosRoute, verified.charge)
}
const taskRows = computed(() => filtered.value.map(task => ({
  task, reason: live.value ? executionBlock(task, robot.problems.value, currentMap.value) : '',
})))
function refreshList() {
  if (!live.value) return
  executionNotice.value = ''
  void robot.store.refreshFresh()
  void props.refreshCatalog()
}

const dialogTitle = computed(() => ({
  delete: '删除任务', run: '模拟执行', repair: '核对路线所属地图',
})[dialogMode.value])
const runBlock = computed(() => {
  if (props.emergency) return selectedTask.value?.status === 'paused'
    ? '请先解除模拟急停。解除后需手动继续任务。' : '请先解除模拟急停。'
  if (runningTask.value && runningTask.value.id !== selectedId.value) return '已有其他任务执行中。'
  return ''
})

function clearFilters() {
  Object.assign(filters.value, defaults())
}

function isInProgress(task) {
  return task.status === 'running' || task.status === 'paused'
}

function totalPoints(task) {
  return task.points.length * task.rounds
}

function pointName(point) {
  return typeof point === 'string' ? point : point?.name
}

function resetSubmission() {
  session++
  submissionError.value = ''
  saving.value = false
}

async function openDialog(mode, task) {
  resetSubmission()
  const current = session
  repairMapId.value = ''
  repairVersion.value = task.gosRoute?.version
  selectedId.value = task.id
  dialogMode.value = mode
  await nextTick()
  if (current === session && props.active && dialog.value && !dialog.value.open) dialog.value.showModal()
}

function canLeaveEditor() {
  if (!props.active || !props.routeId || !routeEditor.value) return true
  return routeEditor.value.canLeave()
}
defineExpose({ canLeaveEditor })

async function repairBinding() {
  if (!props.active || !props.real || saving.value || !repairMapId.value || repairIssue.value) return
  if (!selectedTask.value?.bindingPending || selectedTask.value.gosRoute.version !== repairVersion.value || routeIssue.value) {
    submissionError.value = '路线已更新，请返回任务列表重新核对'
    return
  }
  const current = session
  submissionError.value = ''
  saving.value = true
  try {
    if (await robot.repair(selectedTask.value, repairMapId.value) && current === session) {
      savedId.value = selectedId.value
      dialog.value?.close()
      dialogMode.value = ''
    }
  } catch (error) { if (current === session) submissionError.value = error.message }
  finally { if (current === session) saving.value = false }
}

async function saveTask(route) {
  if (!props.active || !canEditRoute.value || saving.value) return
  const existing = editorTask.value
  const newMetadata = {
    robotId: props.real ? 'm20' : props.robots[0]?.id ?? '', description: '', rounds: 1, dwell: 8, failure: '停止任务', actions: [],
  }
  if (props.real) {
    saving.value = true
    submissionError.value = ''
    const current = session
    const copy = copying.value
    try {
      const saved = await robot.save(route, existing, copy)
      if (current !== session) return
      // Keep names and local task details that are not part of a GOS route.
      const previous = tasks.value.find(task => task.gosRouteId === saved.id)
      const row = { ...newMetadata, ...previous, ...route, gosRouteId: saved.id, id: previous?.id || requestId(), status: 'pending', completed: 0, updated: Date.now() }
      tasks.value = [row, ...tasks.value.filter(task => task.gosRouteId !== saved.id)]
      persist('real')
      routeEditor.value?.markSaved()
      savedId.value = saved.id
      emit('close-route')
    } catch (error) {
      if (current === session) submissionError.value = error.message
    } finally { if (current === session) saving.value = false }
    return
  }
  const metadata = existing ?? newMetadata
  const task = {
    ...metadata, ...route, id: existing?.id || requestId(),
    status: 'pending', completed: 0, updated: Date.now(),
  }
  // existing is resolved from the simulation list. The cache may also contain
  // a real route with the same local ID.
  if (existing) tasks.value = tasks.value.map(item => item === existing ? task : item)
  else tasks.value = [task, ...tasks.value]
  persist('simulation')
  if (!storageError.value) savedId.value = task.id
  routeEditor.value?.markSaved()
  emit('close-route')
}

function copyTask(task) {
  if (!props.active || props.routeId || !visibleTasks.value.includes(task)) return
  if (props.real) { emit('open-route', `copy:${task.id}`); return }
  tasks.value = [{
    ...task, id: requestId(), name: `${task.name.slice(0, 75)}（副本）`,
    points: task.points.map(point => typeof point === 'string' ? point : {
      ...point,
      ...(point.config && { config: { ...point.config } }),
    }),
    actions: [...task.actions], status: 'pending', completed: 0, updated: Date.now(),
  }, ...tasks.value]
  persist('simulation')
  if (!storageError.value) savedId.value = tasks.value[0].id
}

async function removeTask() {
  const task = selectedTask.value
  if (props.real && task?.gosRoute?.version !== repairVersion.value) {
    submissionError.value = '路线版本已变化，请重新核对'
    return
  }
  if (!props.active || dialogMode.value !== 'delete' || !task || isInProgress(task) || saving.value) return
  const current = session
  submissionError.value = ''
  saving.value = true
  try {
    if (props.real) await robot.remove(task)
    if (current !== session) return
    tasks.value = tasks.value.filter(item => props.real ? item.gosRouteId !== task.id : item !== task)
    persist(props.real ? 'real' : 'simulation')
    dialog.value?.close()
  } catch (error) { if (current === session) submissionError.value = error.message }
  finally { if (current === session) saving.value = false }
}

function executeTask(task) {
  if (!props.active || props.routeId || props.real !== Boolean(task.gosRoute)) return
  const current = visibleTasks.value.find(item => item.id === task.id)
  if (!current || current.gosRoute?.version !== task.gosRoute?.version || current.mapId !== task.mapId || current.mapRevision !== task.mapRevision || current.status !== task.status) {
    executionNotice.value = '路线或状态已变化，请重新核对。'
    return
  }
  if (!current.gosRoute) {
    void openDialog('run', current)
    return
  }
  const time = Date.now()
  executionNotice.value = executionBlock(current, robot.readProblems(time), activeMap(time))
  if (!executionNotice.value) emit('open-run', current.id)
}

function updateRun(task, status) {
  task.status = status
  task.updated = Date.now()
  persist('simulation')
}

function clearRunTimer() {
  runVersion++
  window.clearTimeout(timer)
  timer = 0
}

function schedulePoint(task) {
  const version = ++runVersion
  timer = window.setTimeout(() => {
    // A queued callback from before a pause must not advance a resumed run.
    if (version !== runVersion || props.emergency || task.status !== 'running' || runningTask.value !== task) return
    timer = 0
    task.completed += 1
    if (task.completed >= totalPoints(task)) updateRun(task, 'completed')
    else {
      updateRun(task, 'running')
      schedulePoint(task)
    }
  }, task.dwell * 1000)
}

function startRun(task) {
  if (!props.active || props.real || dialogMode.value !== 'run' || selectedTask.value !== task || runBlock.value || task.status === 'running') return
  if (task.status !== 'paused') task.completed = 0
  updateRun(task, 'running')
  schedulePoint(task)
}

function stopRun(task, status) {
  if (!simulationTasks.value.includes(task) || !isInProgress(task)) return
  if (task === runningTask.value) clearRunTimer()
  if (status === 'paused') pausedTask.value = task
  updateRun(task, status)
}

watch(() => props.emergency, value => {
  if (value && runningTask.value) stopRun(runningTask.value, 'paused')
})
function closeDialog() {
  if (dialogMode.value === 'repair' && saving.value) robot.store.invalidateOperations()
  resetSubmission()
  dialogMode.value = ''
  dialog.value?.close()
}

// Route ID alone cannot identify an edit session if the user goes back and
// reopens the same route while the original request is still outstanding.
watch([() => props.active, () => props.real, () => props.routeId], ([active, , routeId]) => {
  if (dialog.value?.open) closeDialog()
  else resetSubmission()
  robot.reset()
  executionNotice.value = ''
  if (!active || routeId) savedId.value = ''
})
onBeforeUnmount(() => {
  session++
  clearRunTimer()
})
</script>

<template>
  <section class="inspection-tasks" :aria-labelledby="routeId ? undefined : 'inspection-tasks-title'">
    <InspectionRouteEditor ref="routeEditor" v-if="active && routeId && canEditRoute" :key="(real ? 'live:' : 'simulation:') + routeId" :task="editorTask" :maps="availableMaps"
      :appearance="appearance" :cloud-style="cloudStyle" :catalog-status="real ? (mapCatalogError ? 'error' : mapCatalog ? 'ready' : 'loading') : catalogStatus"
      :real="real" :catalog-error="real ? mapCatalogError : ''" :active-map-id="real ? currentCatalog?.activeId : ''"
      :copy="copying" :saving="saving" :submission-error="submissionError"
      :uncertain="real && robot.store.configuration.uncertain" @edited="submissionError = ''"
      @save="saveTask" @cancel="emit('close-route')">
      <ConfigurationFeedback v-if="real && robot.store.configuration.uncertain" />
    </InspectionRouteEditor>
    <section v-else-if="routeId" class="task-list" aria-labelledby="unavailable-route-title">
      <header class="task-list-header"><h3 id="unavailable-route-title">巡检路线</h3></header>
      <div class="task-empty">
        <p>{{ waitingForRoute ? robot.error.value || '正在读取巡检路线和所属地图…' : editorTask ? '请结束当前任务后再编辑路线。' : '未找到要编辑的巡检任务。' }}</p>
        <button type="button" class="task-button" @click="emit('close-route')">返回任务列表</button>
      </div>
    </section>
    <template v-else-if="active">
    <ConfigurationFeedback v-if="real && robot.store.configuration.uncertain" />
    <header class="tasks-intro">
      <div>
        <h2 id="inspection-tasks-title">{{ real ? '巡检任务' : '仿真巡检任务' }}</h2>
        <p class="tasks-intro-description">{{ real ? '按路线显示当前执行状态，历史结果请查看巡检记录。绑定一致后仍需启动检查。' : '本地路线仅用于仿真，保存在当前浏览器。' }}</p>
      </div>
      <div class="task-header-actions">
        <button v-if="real" type="button" class="task-button" @click="emit('open-advanced')">高级路线编辑</button>
        <button v-if="real" type="button" class="task-button" @click="emit('open-schedule')">周期巡检</button>
        <button type="button" class="task-button task-primary task-create" @click="emit('open-route', 'new')">
          <Plus :size="17" aria-hidden="true" />新建任务
        </button>
      </div>
    </header>

    <div class="task-summary" role="group" aria-label="按任务状态查看">
      <button v-for="[status, label] in statuses" :key="status" type="button" class="task-stat"
        :aria-pressed="filters.statusFilter === status" @click="filters.statusFilter = status">
        <span>{{ statusText(status,label) }}</span><strong>{{ counts[status] ?? '—' }}</strong>
      </button>
    </div>

    <div class="task-filters" :class="{ 'with-map-filter': real }" role="search" aria-label="任务筛选">
      <label class="task-field task-search">
        <span>搜索任务</span>
        <input v-model="filters.search" data-testid="task-search" type="search" placeholder="任务名称、巡检点或场景">
      </label>
      <label class="task-field">
        <span>执行状态</span>
        <span class="task-select">
          <select v-model="filters.statusFilter" data-testid="task-statusFilter">
            <option v-for="[status, label] in statuses" :key="status" :value="status">
              {{ status === 'all' ? '全部状态' : statusText(status,label) }}
            </option>
          </select>
          <ChevronDown :size="15" aria-hidden="true" />
        </span>
      </label>
      <label class="task-field">
        <span>机器狗</span>
        <span class="task-select">
          <select v-model="filters.robotFilter" data-testid="task-robotFilter">
            <option value="">全部机器狗</option>
            <option v-if="missingRobot" :value="filters.robotFilter" disabled>{{ filters.robotFilter }}（已不可用）</option>
            <option v-for="robot in availableRobots" :key="robot.id" :value="robot.id">{{ robot.name }}</option>
          </select>
          <ChevronDown :size="15" aria-hidden="true" />
        </span>
      </label>
      <label v-if="real" class="task-field">
        <span>巡检地图</span>
        <span class="task-select">
          <select v-model="filters.mapFilter" data-testid="task-mapFilter" aria-label="按巡检地图筛选">
            <option value="">全部地图</option>
            <option v-if="mapPlaceholder" :value="filters.mapFilter" disabled>{{ mapPlaceholder }}</option>
            <option v-for="map in filterMaps" :key="map.id" :value="map.id">{{ map.label }}</option>
          </select>
          <ChevronDown :size="15" aria-hidden="true" />
        </span>
      </label>
      <button type="button" class="task-button task-clear" :disabled="!hasFilters" @click="clearFilters">清除筛选</button>
    </div>

    <p v-if="storageError" class="task-error" role="alert">{{ storageError }}</p>
    <p v-if="executionNotice" class="task-error" role="status">{{ executionNotice }}</p>
    <p v-if="savedHidden" class="task-notice" role="status">已保存，当前筛选下不可见。可点击「清除筛选」查看。</p>
    <div v-if="pausedHidden" class="task-notice task-pause-notice" role="status">
      <span>本地演示已暂停，当前筛选未显示该任务。{{ pausedTask.name }}</span>
      <button type="button" class="task-button" @click="executeTask(pausedTask)">查看进度</button>
    </div>

    <section class="task-list" aria-labelledby="task-list-title">
      <header class="task-list-header">
        <h3 id="task-list-title">{{ real ? '实机路线' : '任务列表' }}</h3>
        <div class="task-tally">
          <p aria-live="polite">显示 {{ incomplete ? '—' : filtered.length }} / {{ routeIssue ? '—' : visibleTasks.length }} 项</p>
          <button v-if="real" type="button" class="task-button" :disabled="robot.store.refreshing" @click="refreshList">刷新列表</button>
        </div>
      </header>
      <p v-if="bindingSummary" class="task-notice">{{ bindingSummary }}</p>
      <p v-if="listIssue"  class="task-notice" role="status">{{ listIssue }}</p>

      <table v-if="filtered.length" aria-labelledby="task-list-title">
        <thead>
          <tr><th v-for="column in columns" :key="column" scope="col">{{ column }}</th></tr>
        </thead>
        <tbody>
          <tr v-for="({ task, reason }, index) in taskRows" :key="task.id">
            <td class="task-info">
              <strong>{{ task.name }}</strong>
              <small v-if="real && task.gosRoute"> v{{ task.gosRoute.version }}</small>
              <p v-if="task.description">{{ task.description }}</p>
              <div v-if="task.actions.length" class="task-actions-tags">
                <span v-for="action in task.actions" :key="action">{{ action }}</span>
              </div>
            </td>
            <td class="task-context" data-label="机器狗 / 场景">
              <span>{{ robotNames[task.robotId] || '未分配机器狗' }}</span>
              <p>{{ task.scene }}</p>
              <p v-if="real && task.conflicts?.length" class="task-error">{{ task.conflicts.join('。') }}</p>
              <button v-if="real && task.bindingPending" type="button" class="task-button task-repair"
                :disabled="saving || isInProgress(task)" @click="openDialog('repair', task)">核对并补绑</button>
            </td>
            <td class="task-context" data-label="巡检配置">
              <span>{{ task.points.length }} 个巡检点 · {{ task.rounds }} 轮</span>
              <p v-if="task.dwell != null">默认停留 {{ task.dwell }} 秒</p>
              <p v-if="task.failure">异常：{{ task.failure }}</p>
            </td>
            <td data-label="状态">
              <span class="task-status" :data-status="task.status">{{ statusText(task.status) }}</span>
              <p v-if="isInProgress(task)" class="task-progress">{{ task.completed }} / {{ totalPoints(task) }} 点</p>
            </td>
            <td class="task-time" data-label="更新时间">
              <time v-if="task.updated" :datetime="new Date(task.updated).toISOString()">{{ dateFormat.format(task.updated) }}</time><span v-else>—</span>
            </td>
            <td class="task-operation-cell">
              <div class="task-operations">
                <button type="button" class="task-button task-primary" :disabled="!!reason"
                  :aria-describedby="reason ? 'task-run-reason-' + index : undefined" @click="executeTask(task)">
                  {{ isInProgress(task) ? '进度' : '执行' }}
                </button>
                <button type="button" class="task-button" :disabled="isInProgress(task)" @click="emit('open-route', task.id)">编辑</button>
                <button type="button" class="task-button" @click="copyTask(task)">复制</button>
                <button type="button" class="task-button task-danger" :disabled="isInProgress(task)" @click="openDialog('delete', task)">删除</button>
              </div>
              <p v-if="reason" :id="'task-run-reason-' + index" class="task-run-reason">{{ reason }}</p>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-else-if="!incomplete" class="task-empty">
        <p>{{ visibleTasks.length ? '没有符合条件的任务。' : '暂无巡检任务。' }}</p>
        <button type="button" class="task-button" @click="visibleTasks.length ? clearFilters() : emit('open-route', 'new')">
          {{ visibleTasks.length ? '清除筛选' : '新建任务' }}
        </button>
      </div>
    </section>

    <dialog ref="dialog" @cancel.prevent="closeDialog" class="task-dialog" aria-labelledby="task-dialog-title">
      <div class="task-dialog-heading">
        <h3 id="task-dialog-title">{{ dialogTitle }}</h3>
        <button type="button" class="task-button task-close" aria-label="关闭" @click="closeDialog"><X :size="18" /></button>
      </div>

      <template v-if="dialogMode === 'repair'">
        <ConfigurationFeedback v-if="robot.store.configuration.uncertain" />
        <p class="task-dialog-text">仅更新「{{ selectedTask?.name }}」V{{ repairVersion }} 的地图绑定。请核对点位与地图，不会重新保存路线。</p>
        <label class="task-field task-repair">
          <span>所属地图</span>
          <select v-model="repairMapId" :disabled="saving">
            <option value="">请选择地图</option>
            <option v-for="map in availableMaps" :key="map.id" :value="map.id">{{ map.label }}</option>
          </select>
        </label>
        <p class="task-dialog-text">原地图 {{ originalBinding?.mapKey || '未绑定' }} · 原修订 {{ originalBinding?.mapRevision || '缺失' }}</p>
        <details v-if="repairRevision" class="task-dialog-text"><summary>查看目标地图修订</summary>{{ repairRevision }}</details>
        <div v-if="preview" class="repair-preview">
          <OccupancyStage :map="preview.map" :raster="preview.raster" :route="previewPoints"
            :layers="{grid:true,route:true}" :appearance="appearance" />
        </div>
        <p class="task-dialog-text" :class="{'task-error':repairIssue && repairMapId}" role="status">
          {{ repairIssue || '所有点位均在栅格范围内，请对照原图确认路线位置。' }}
        </p>
        <details v-if="selectedTask?.gosRoute"  class="task-dialog-text">
          <summary>核对 {{ selectedTask.points.length }} 个点位和末点动作</summary>
          <ol style="max-height: 25vh; overflow: auto">
            <li v-for="(p, index) in selectedTask.gosRoute.points" :key="index">
              X {{ p.x }} · Y {{ p.y }} · Z {{ p.z ?? '—' }} · {{ p.pointTask?.action || 'NONE' }}
            </li>
          </ol>
        </details>
        <p v-if="submissionError || robot.store.configurationBlock()" class="task-error" role="alert">{{ submissionError || robot.store.configurationBlock() }}</p>
        <div class="task-dialog-actions">
          <button class="task-button" type="button" @click="closeDialog">取消</button>
          <button class="task-button task-primary" type="button" :disabled="saving || !selectedTask?.bindingPending || !!routeIssue || !!repairIssue || !!robot.store.configurationBlock()" @click="repairBinding">
            {{ saving ? '正在核对…' : '读取服务器版本并核对' }}
          </button>
        </div>
      </template>
      <template v-if="dialogMode === 'delete' && selectedTask">
        <p class="task-dialog-text">确定删除「{{ selectedTask.name }}」？<span v-if="real"> v{{ selectedTask.gosRoute.version }} · ID {{ selectedTask.id }}</span></p>
        <p v-if="submissionError" class="task-error" role="alert">{{ submissionError }}</p>
        <div class="task-dialog-actions">
          <button type="button" class="task-button" @click="closeDialog">取消</button>
          <button type="button" class="task-button task-danger" :disabled="saving" @click="removeTask">确认删除</button>
        </div>
      </template>

      <template v-else-if="!real && dialogMode === 'run' && selectedTask">
        <p class="task-run-name">{{ selectedTask.name }}</p>
        <p class="task-dialog-text">本地演示，不控制设备。离线也可运行，关闭弹窗不会终止任务。</p>
        <div class="task-run-controls">
          <span role="status">{{ connected ? '仿真已连接' : '仿真离线' }}{{ emergency ? ' · 模拟急停已触发' : '' }}</span>
          <button type="button" class="task-button task-danger" data-testid="task-emergency"
            :aria-pressed="emergency" @click="emit('emergency')">{{ emergency ? '解除模拟急停' : '模拟急停' }}</button>
        </div>
        <label class="task-run-progress">
          <span>{{ statusLabels[selectedTask.status] }} · {{ selectedTask.completed }} / {{ totalPoints(selectedTask) }} 点</span>
          <progress :value="selectedTask.completed" :max="totalPoints(selectedTask)"></progress>
        </label>
        <p v-if="runBlock" class="task-error" role="status">{{ runBlock }}</p>
        <div class="task-dialog-actions">
          <button v-if="isInProgress(selectedTask)" type="button" class="task-button task-danger" @click="stopRun(selectedTask, 'terminated')">终止任务</button>
          <button v-if="selectedTask.status === 'running'" type="button" class="task-button task-primary" @click="stopRun(selectedTask, 'paused')">暂停任务</button>
          <button v-else type="button" class="task-button task-primary" :disabled="Boolean(runBlock)" @click="startRun(selectedTask)">
            {{ selectedTask.status === 'paused' ? '继续模拟' : '开始模拟' }}
          </button>
        </div>
      </template>
    </dialog>
    </template>
  </section>
</template>

<style src="./inspection-tasks.css" scoped></style>
