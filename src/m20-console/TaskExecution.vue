<script setup lang="ts">
import { chargingBlock, routeFeatureBlock } from './patrolReadiness'
import { telemetryIssue } from './deviceDiagnostics'
import { computed, inject, onBeforeUnmount, onMounted, onUnmounted, ref, watch } from 'vue'
import { consoleKey } from './store'
import { request, recordStart, recordStop, recordStatus, recordFiles, recordSync } from './api'
import type { TaskAction, TaskMode } from './types'
import type { WorkbenchMapCatalog } from '../workbench/useWorkbenchMapCatalog'
import { defaultPatrolRoute, observedPatrolRoute, rememberPatrolRoute } from './patrolRoutePreference'
import { isAutonomousRoute } from './routeModel'
import { routesForMap, matchesRouteBinding } from './routeMaps'
import { patrolDockText, readPatrolDock, samePatrolDock } from './patrolDock'
import { scheduleMotionBlock } from './patrolSchedule'
import { verified, scheduleReadBlock } from './capabilities'
import DockCoordinates from './DockCoordinates.vue'
import PendingLaunchReview from './PendingLaunchReview.vue'

const props = defineProps<{
  requestedRouteId?: string
  requestedMode?: string
  focusDock?: boolean
  conflict?: string
  catalog: WorkbenchMapCatalog | null
  catalogError?: string
  catalogReadAt: number
  refreshCatalog: () => Promise<void>
}>()
const emit = defineEmits<{ navigate: [options: Record<string, unknown>] }>()
const store = inject(consoleKey)!
const mode: TaskMode = props.requestedMode === 'CHARGE' ? 'CHARGE' : 'PATROL'
const customMotion = ref(false)
const confirmed = ref(false)
const checkingPatrol = ref(false)
const patrolError = ref('')
const mapKey = computed(() => props.catalog?.activeId || '')
const mapRevision = computed(() => props.catalog?.revisions?.[mapKey.value])
const routeError = computed(() => store.routes.error || store.routeMaps.error || props.catalogError)
const selectedRouteId = ref('')
const serverPatrolRoute = ref('')
const routeIssue = ref('')
const eligibleRoutes = computed(() => store.routes.stale || store.routeMaps.stale ? []
  : routesForMap(store.routes.data, store.routeMaps.data, mapKey.value, mapRevision.value))
const selectedRoute = computed(() => eligibleRoutes.value.find(item => item.id === selectedRouteId.value))
const dockMapId = computed(() => mode === 'CHARGE' ? selectedRoute.value?.points[0]?.mapId
  : props.focusDock ? selectedRoute.value?.points.at(-1)?.mapId : undefined)
const dockCoordinates = ref<HTMLElement | null>(null)
const chargeCard = ref<InstanceType<typeof DockCoordinates> | null>(null)
let mounted = true
onBeforeUnmount(() => { mounted = false })

// Navigation changes replace the form. Once an explicit selection becomes
// invalid it can only be restored by an operator, never by a later poll.
let boundVersion: number | undefined
let boundMap: string | undefined
const explicit = Boolean(props.requestedRouteId || props.focusDock || mode === 'CHARGE')
if (!explicit) onMounted(async () => {
  try {
    serverPatrolRoute.value = (await request<{routeId: string}>('/api/patrol/last-route'))?.routeId || ''
  } catch { /* Ignore an unavailable optional preference. */ }
})
watch([eligibleRoutes, mapKey, () => store.task.data, serverPatrolRoute], ([routes, key, task]) => {
  if (store.routes.stale || store.routeMaps.stale || !props.catalog || routeIssue.value) return
  if (explicit) {
    const route = routes.find(item => item.id === props.requestedRouteId)
    if (!route || !key || (boundVersion !== undefined && (route.version !== boundVersion || key !== boundMap))) {
      routeIssue.value = '指定路线不存在、版本已变化或所属地图待同步，请重新选择路线。'
      selectedRouteId.value = ''
      return
    }
    boundVersion = route.version
    boundMap = key
    selectedRouteId.value = route.id
  } else {
    const observed = observedPatrolRoute(routes, task)
    if (observed && task && ['RUNNING', 'PAUSED'].includes(task.status)) rememberPatrolRoute(observed)
    selectedRouteId.value = defaultPatrolRoute(routes, task, serverPatrolRoute.value)
  }
}, { immediate: true })
watch(dockCoordinates, card => {
  if (card && props.focusDock) {
    card.focus({ preventScroll: true })
    card.scrollIntoView({ block: 'start', inline: 'nearest' })
  }
}, { flush: 'post' })

function selectRoute(id: string) {
  if (!id) return
  if (id === props.requestedRouteId && routeIssue.value) {
    boundVersion = undefined
    routeIssue.value = ''
    const route = eligibleRoutes.value.find(item => item.id === id)
    if (route) {
      selectedRouteId.value = id
      boundVersion = route.version
      boundMap = mapKey.value
    }
    return
  }
  emit('navigate', { editorId: id, mode, focus: props.focusDock ? 'dock' : '', replace: true })
}
function selectMode(value: string) {
  if (value !== 'PATROL' && !(value === 'CHARGE' && verified.charge)) return
  emit('navigate', { editorId: selectedRouteId.value || props.requestedRouteId, mode: value, replace: true })
}
function openPanel(panel: 'routes' | 'schedule') {
  emit('navigate', { panel, editorId: selectedRouteId.value || props.requestedRouteId })
}
const coordinate = (value: number | undefined) => Number.isFinite(value) ? value!.toFixed(2) : '—'
const statusLabel = (status: string | undefined) => ({ RUNNING: '运行中', PAUSED: '已暂停', SUCCEEDED: '已完成', FAILED: '失败', CANCELED: '已取消', CREATED: '已创建', INITIALIZED: '已初始化' }[status || ''] || status || '待命')

function fresh(resource: { stale: boolean; updatedAt: number }) {
  return !resource.stale && resource.updatedAt > 0 && Date.now() - resource.updatedAt < 15000
}
function stateBlock() {
  void store.now
  const reading = telemetryIssue(store, Date.now())
  if (reading) return reading
  const reason = scheduleReadBlock(store.schedule) || scheduleMotionBlock(store.schedule.data)
  if (reason) return reason
  if (!fresh(store.mapSession) || store.mapSession.data?.mapping !== false) return '请先核实建图已停止'
  if (!mapKey.value || !props.catalogReadAt || Date.now() - props.catalogReadAt >= 15000
    || ![store.maps, store.routes, store.routeMaps].every(fresh)) return '等待地图和路线数据同步'
  const active = store.maps.data?.filter(item => item.active)
  if (active?.length !== 1 || active[0]?.id !== mapKey.value) return '请核实 GOS 与地图目录的活动地图一致'
  const robot = store.robot.data
  if (!fresh(store.robot) || !robot?.reachable || robot.stale || robot.hardwareEmergencyStop !== 0
    || !robot.navigationReady || !robot.localizationReady) return '请先核实实机连接、急停、导航和定位状态'
  if (robot.chargeState !== 0) return chargingBlock(robot.chargeState)
  return ''
}
function startBlock() {
  if (props.conflict) return props.conflict
  if (mode === 'CHARGE' && !verified.charge) return '当前后端未验证回桩充电'
  if (routeIssue.value) return routeIssue.value
  const route = selectedRoute.value
  if (!route?.points.length) return '请选择包含点位且地图已同步的路线'
  const reason = [routeFeatureBlock(route, verified.charge), stateBlock()].filter(Boolean).join('。') || (mode === 'CHARGE' ? store.chargeBlock() : store.directBlock())
  if (reason) return reason
  if (route.points.some(point => point.pointInfo === 3)) return '请在路线编辑中转换旧充电终点后重新核对'
  if (route.points.some(point => point.pointTask?.approachSpeed != null && point.pointTask.approachSpeed !== 1)) return '人员接近仅允许继承或低速'
  if (mode === 'CHARGE') {
    if (!chargeCard.value?.validPreview()) return '桩位来源、地图或版本尚未核对'
  } else {
    if (route.points.some(p => p.pointTask?.action === 'CHARGE') && !verified.charge) return '当前后端未验证路线末点回充'
    if (!customMotion.value && !isAutonomousRoute(route)) return '路线包含自定义点位参数，请明确勾选按点位参数执行'
  }
  return ''
}
const prerequisite = computed(startBlock)
const blocked = computed(() => prerequisite.value || (!confirmed.value ? '请确认现场安全条件' : ''))
watch([selectedRouteId, customMotion, mapKey, mapRevision, () => selectedRoute.value?.version,
  () => store.dockPreview?.revision, () => store.stopState.pending, prerequisite], () => {
  confirmed.value = false
}, { flush: 'sync' })

async function launch() {
  if (!confirmed.value || checkingPatrol.value || startBlock()) return
  const route = selectedRoute.value!
  const autonomous = !customMotion.value
  const key = mapKey.value
  const revision = mapRevision.value
  const valid = store.beginOperation()
  const current = () => mounted && valid() && confirmed.value && mapKey.value === key && revision === mapRevision.value
    && selectedRoute.value?.id === route.id && selectedRoute.value?.version === route.version
    && autonomous === !customMotion.value && !startBlock()
  checkingPatrol.value = true
  patrolError.value = ''
  try {
    const dock = mode === 'PATROL' ? await readPatrolDock(route, key) : null
    if (!current()) return
    const preview = mode === 'CHARGE' ? chargeCard.value!.snapshot() : null
    const motion = mode === 'CHARGE' ? '回桩充电' : autonomous ? '低速自主巡检' : '按点位参数巡检'
    const detail = preview ? ' 接近点 X ' + coordinate(preview.x) + ' / Y ' + coordinate(preview.y) + ' 米。' : patrolDockText(dock)
    if (!window.confirm('确认开始' + motion + '「' + route.name + '」？\n地图 ' + key + '。' + detail + '\n请确认通道已清空、急停可用且操作员在场。')) return
    if (!current()) return
    await Promise.all([store.refreshFresh(), props.refreshCatalog()])
    if (!current()) throw new Error('操作已撤销或状态已变化，请重新核对')
    if (mode === 'CHARGE') {
      const next = await chargeCard.value!.readFresh()
      if (!current() || !preview || JSON.stringify(next) !== JSON.stringify(preview)) throw new Error('充电位置或版本已变化，请重新核对')
    } else {
      const next = await readPatrolDock(route, key)
      if (!current() || !samePatrolDock(dock, next) || dock?.revision !== next?.revision) throw new Error('末点回充信息或巡检状态已变化，请重新核对')
    }
    if (!current()) return
    confirmed.value = false
    await store.launch(route.id, mode, true, autonomous, {
      dockCoordinateRevision: preview?.revision ?? dock?.revision, mapKey: key, mapRevision: revision ?? undefined,
      routeVersion: route.version, faceRecordedDock: mode === 'PATROL',
    })
  } catch (reason) {
    if (mounted && valid()) patrolError.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    confirmed.value = false
    checkingPatrol.value = false
  }
}
const taskControlsBlocked = computed(() => store.busy || checkingPatrol.value || store.directOperation.uncertain
  || !fresh(store.task) || !fresh(store.health) || !store.health.data?.controlEnabled || store.stopState.pending)
function resumeIssue() {
  const route = store.task.data?.route
  if (store.configuration.uncertain || store.settingsOperation.pending || store.settingsOperation.uncertain || store.pendingLaunch) return '存在待核对的操作'
  if (!matchesRouteBinding(route, store.routeMaps.data, mapKey.value, mapRevision.value)
    || !eligibleRoutes.value.some(r => r.id === route?.id && r.version === route.version)) return '任务路线或所属地图已变化'
  if (route?.points.some(p => p.pointTask?.action === 'CHARGE') && !verified.charge) return '当前后端未验证末点回充'
  return stateBlock()
}
const resumeBlock = computed(resumeIssue)
async function act(action: TaskAction) {
  const task = store.task.data
  if (!task || taskControlsBlocked.value || (action === 'resume' && resumeIssue())) return
  const revision = mapRevision.value
  const label = { pause: '暂停', resume: '继续', cancel: '取消' }[action]
  if (!window.confirm('确认' + label + '任务 ' + task.id + '？' + (action === 'resume' ? '\n继续任务可能产生机器人运动，请确认现场安全。' : ''))) return
  const valid = store.beginOperation()
  checkingPatrol.value = true
  patrolError.value = ''
  try {
    if (action === 'resume') {
      const key = mapKey.value
      await Promise.all([store.refreshFresh(), props.refreshCatalog()])
      if (!mounted || !valid()) return
      const next = store.task.data
      if (key !== mapKey.value || revision !== mapRevision.value || next?.id !== task.id || next.status !== 'PAUSED' || next.route.id !== task.route.id
        || next.route.version !== task.route.version || !fresh(store.task) || resumeIssue()) throw new Error('任务、地图或路线已变化，请重新核对')
    }
    if (mounted && valid()) await store.act(task.id, action, revision)
  } catch (reason) {
    if (mounted && valid()) patrolError.value = reason instanceof Error ? reason.message : String(reason)
  } finally { checkingPatrol.value = false }
}

// ---------------- 巡检录制 ----------------
const rec = ref<{ recording: boolean; name: string; size: number }>({ recording: false, name: '', size: -1 })
const recBusy = ref(false)
const recError = ref('')
const recPending = ref<string[]>([])   // GOS 上待回传的文件名
let recTimer: number | undefined

function humanSize(n: number) {
  if (n < 0) return '—'
  if (n < 1024) return n + ' B'
  if (n < 1048576) return (n / 1024).toFixed(0) + ' KB'
  if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB'
  return (n / 1073741824).toFixed(2) + ' GB'
}

async function refreshRecord() {
  try {
    const st = await recordStatus()
    if (!st) return
    rec.value = { recording: st.recording, name: st.name, size: st.size }
    recError.value = ''
  } catch (e) {
    recError.value = e instanceof Error ? e.message : String(e)
  }
}

async function refreshRecordFiles() {
  try {
    const list = await recordFiles()
    recPending.value = (list ?? []).map(f => f.name)
  } catch { /* 忽略, 不影响主流程 */ }
}

async function toggleRecord() {
  if (recBusy.value) return
  recBusy.value = true; recError.value = ''
  try {
    if (rec.value.recording) {
      const st = await recordStop()
      if (!st) throw new Error('停止录制未返回结果')
      rec.value = { recording: false, name: st.name, size: st.size }
      await refreshRecordFiles()
      // 停止后自动回传并清理 GOS 本地文件
      if (st.name && mounted) {
        await recordSync()
        // 回传是异步的, 稍后再刷新一次列表
        window.setTimeout(() => { if (mounted) void refreshRecordFiles() }, 4000)
      }
    } else {
      const st = await recordStart()
      if (!st) throw new Error('开始录制未返回结果')
      rec.value = { recording: true, name: st.name, size: st.size }
    }
  } catch (e) {
    recError.value = e instanceof Error ? e.message : String(e)
    await refreshRecord()
  } finally {
    recBusy.value = false
  }
}

onMounted(() => {
  void refreshRecord()
  void refreshRecordFiles()
  // 读取当前任务的录制状态。
  recTimer = window.setInterval(() => { void refreshRecord() }, 2000)
})
onUnmounted(() => { if (recTimer) window.clearInterval(recTimer) })
</script>
<template>
  <div class="execution">
    <PendingLaunchReview />
    <p v-if="store.operationError" class="notice error" role="alert">{{ store.operationError }}</p>
    <p v-if="store.operationMessage" class="notice success" role="status">{{ store.operationMessage }}</p>

    <p class="hint">请选择当前地图的已保存路线。核对现场条件后，手动确认启动。</p>
    <p v-if="store.robot.error" class="notice error">机器人：{{ store.robot.error }} · 保留上次数据，不代表当前设备状态。</p>
    <div class="work-grid">
      <section class="panel"><div class="panel-title"><span class="section-index">01</span><h2>任务控制</h2><span class="tag">显式启动</span></div>
        <label class="field">巡检地图 <strong>{{ catalog?.activeId || '未读取到活动地图' }}</strong></label>
        <label class="field">巡检路线<select :value="selectedRouteId" data-testid="route-select" :disabled="store.busy || !eligibleRoutes.length" @change="selectRoute(($event.target as HTMLSelectElement).value)"><option value="" disabled>{{ store.routes.loading || store.routeMaps.loading ? '正在读取路线…' : '请选择路线' }}</option><option v-for="route in eligibleRoutes" :key="route.id" :value="route.id">{{ route.name }} · v{{ route.version }}</option></select></label>
        <p v-if="routeIssue" class="error-text" role="alert">{{ routeIssue }}</p>
        <p v-if="routeError" class="error-text">{{ routeError }}</p><p v-else-if="catalog?.activeId && !store.routes.loading && !store.routeMaps.loading && !eligibleRoutes.length" class="muted">当前地图没有匹配的路线。请核对路线版本、所属地图和地图修订，必要时重新绑定。</p>
        <label class="field">任务模式<select :value="mode" :disabled="store.busy || checkingPatrol" @change="selectMode(($event.target as HTMLSelectElement).value)"><option value="PATROL">避障巡检 · 整条路线</option><option value="CHARGE" :disabled="!verified.charge">一键充电 · 地图标定点</option></select></label>
        <label v-if="mode==='PATROL'" class="site-confirm"><input v-model="customMotion" data-testid="custom-motion" type="checkbox" :disabled="store.busy"><span>按点位参数执行<small>保留直线/楼梯、速度、姿态及朝向；不自动改成平地低速</small></span></label>
        <p class="hint">{{ verified.charge ? '充电使用当前地图已核对的接近点。' : '当前后端未验证回桩充电，暂不开放。' }}</p>
        <section v-if="dockMapId !== undefined" id="dock-coordinates" ref="dockCoordinates" tabindex="-1" aria-label="回充接近点核对">
          <DockCoordinates ref="chargeCard" :map-id="dockMapId" :map-key="mapKey" />
        </section>
        <label class="site-confirm"><input v-model="confirmed" data-testid="site-confirm" type="checkbox" :disabled="!!prerequisite || checkingPatrol"><span><strong>现场安全条件已确认</strong><small>通道清空，急停可用，操作员在场</small></span></label>
        <button class="primary full" data-testid="start-task" :disabled="!!blocked || checkingPatrol" @click="launch">{{ store.busy || checkingPatrol ? '等待后端结果…' : mode === 'CHARGE' ? '确认并启动充电' : '确认并启动巡检' }}</button>
        <p v-if="patrolError" class="error-text" role="alert">{{ patrolError }}</p>
        <p class="hint warning">{{ blocked || '启动后机器人可能运动；仍需下一步确认。' }}</p>
        <div class="button-row"><button :disabled="taskControlsBlocked || store.task.data?.status !== 'RUNNING'" @click="act('pause')">暂停</button><button :disabled="taskControlsBlocked || !!resumeBlock || store.task.data?.status !== 'PAUSED'" :title="resumeBlock" @click="act('resume')">继续</button><button class="danger" :disabled="taskControlsBlocked || !store.task.data || ['FAILED','SUCCEEDED','CANCELED'].includes(store.task.data.status)" @click="act('cancel')">取消任务</button></div>
        <!-- 巡检录制: 仅在巡检运行中可操作 -->
        <div class="record-row" data-testid="record-row">
          <button
            class="record-toggle"
            :class="{ active: rec.recording }"
            data-testid="record-toggle"
            :disabled="recBusy || store.task.data?.status !== 'RUNNING'"
            :title="store.task.data?.status !== 'RUNNING' ? '巡检运行中才能录制' : (rec.recording ? '停止录制并回传' : '开始录制巡检视频')"
            @click="toggleRecord">
            <span class="dot" :class="{ live: rec.recording }"></span>
            {{ recBusy ? '处理中…' : rec.recording ? '停止录制' : '开始录制' }}
          </button>
          <span v-if="rec.recording" class="record-meta" data-testid="record-meta">
            ● 录制中 {{ rec.name }} · {{ humanSize(rec.size) }}
          </span>
          <span v-else-if="recPending.length" class="record-meta">
            待回传 {{ recPending.length }} 个
          </span>
          <span v-else class="record-meta muted">未录制</span>
        </div>
        <p v-if="recError" class="error-text" role="alert" data-testid="record-error">录制操作失败：{{ recError }}</p>
        <p v-if="resumeBlock&&store.task.data?.status==='PAUSED'" class="warning">不能继续：{{ resumeBlock }}</p>
        <div class="button-row">
          <button data-testid="tool-routes" @click="openPanel('routes')">编辑路线与点位</button>
          <button data-testid="tool-schedule" @click="openPanel('schedule')">设置周期执行</button>
        </div>
      </section>
      <section class="panel"><div class="panel-title"><span class="section-index">02</span><h2>当前任务</h2><span v-if="store.task.stale" class="tag warning">陈旧</span><span v-else class="tag">{{ statusLabel(store.task.data?.status) }}</span></div>
        <p v-if="store.task.loading" class="empty">正在加载活动任务…</p><p v-if="store.task.error" class="error-text">{{ store.task.error }} · 上次快照已保留</p>
        <template v-if="store.task.data">
          <dl class="details">
            <div><dt>任务编号</dt><dd class="mono">{{ store.task.data.id }}</dd></div>
            <div><dt>任务路线</dt><dd>{{ store.task.data.route.name }}</dd></div>
            <div><dt>状态</dt><dd>{{ statusLabel(store.task.data.status) }} · {{ store.task.data.startPhase || '—' }}</dd></div>
            <div><dt>当前点位</dt><dd>{{ store.task.data.currentPointIndex + 1 }} / {{ store.task.data.totalPoints }}</dd></div>
            <div><dt>到点任务阶段</dt><dd>{{ store.task.data.pointTaskPhase || '—' }}</dd></div>
            <div><dt>导航反馈</dt><dd>{{ store.task.data.navigation?.phase || '—' }} / {{ store.task.data.navigation?.status || '—' }}</dd></div>
            <div><dt>导航 value</dt><dd data-testid="navigation-value">{{ store.task.data.navigation?.value ?? '—' }}</dd></div>
            <div><dt>设备错误码</dt><dd>{{ store.task.data.navigation?.rawErrorCode ?? '—' }}</dd></div>
          </dl>
          <p v-if="store.task.data.scanProgress?.diagnostic" class="notice">{{ store.task.data.scanProgress.diagnostic }}</p>
          <p v-if="store.task.data.failureCode || store.task.data.holdReason" class="notice error">{{ store.task.data.failureCode || store.task.data.holdReason }}<br>{{ store.task.data.holdGuidance }}</p>
          <progress :value="store.task.data.completedPoints" :max="store.task.data.totalPoints || 1"></progress>
        </template>
        <p v-else-if="!store.task.loading" class="empty">{{ store.task.error ? '无法确认当前任务状态' : '暂无活动任务 · 页面不会自动启动运动' }}</p>
        <div class="subheading">任务事件 <small>来自当前任务快照，最新在前</small></div><ol v-if="store.task.data?.events?.length" class="events"><li v-for="(event, index) in [...store.task.data.events].reverse().slice(0, 60)" :key="index"><span class="event-dot"></span><code>{{ event }}</code></li></ol><p v-else class="muted">暂无任务事件</p>
      </section>
    </div>
    <section class="panel route-summary"><div class="panel-title"><h2>路线快照</h2><span class="muted">仅查看，不修改已保存路线</span></div><template v-if="selectedRoute"><p>{{ selectedRoute.name }} · {{ selectedRoute.points.length }} 个点位 · 版本 {{ selectedRoute.version }}</p><div class="table-scroll"><table><thead><tr><th>点位</th><th>地图</th><th>X / Y (m)</th><th>到点动作</th></tr></thead><tbody><tr v-for="point in selectedRoute.points" :key="point.sequence"><td>{{ point.sequence + 1 }}</td><td>{{ point.mapId }}</td><td class="mono">{{ coordinate(point.x) }} / {{ coordinate(point.y) }}</td><td>{{ point.pointTask?.action || 'NONE' }}</td></tr></tbody></table></div></template><p v-else class="empty">请选择路线查看点位</p></section>
  </div>
</template>
<style scoped>
.execution { max-width: 1320px; margin-inline: auto; }
.execution .panel { background: var(--ui-surface); color: var(--ui-text); border-color: var(--ui-line); }
.execution .button-row { flex-wrap: wrap; }
.execution :is(h2, strong, table, th, td, progress) { color: var(--ui-text); border-color: var(--ui-line); }
.execution :is(.section-index, code) { color: var(--ui-accent); }
.execution .work-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.execution .hint { font-size: 13px; line-height: 1.65; }
@media (max-width: 1120px) {
  .execution .work-grid { grid-template-columns: minmax(0, 1fr); }
}
/* ---- 巡检录制按钮 ---- */
.record-row{display:flex;align-items:center;gap:10px;margin-top:8px;flex-wrap:wrap}
.record-toggle{display:inline-flex;align-items:center;gap:8px}
.record-toggle .dot{width:9px;height:9px;border-radius:50%;background:#8a9aa1;display:inline-block}
.record-toggle .dot.live{background:#e5484d;box-shadow:0 0 6px #e5484d;animation:recpulse 1.4s infinite}
.record-toggle.active{border-color:#e5484d;color:#ffb4b6}
.record-meta{font-size:12px;color:#9abf9f}
.record-meta.muted{color:#6b7c84}
@keyframes recpulse{0%,100%{opacity:1}50%{opacity:.35}}
</style>
