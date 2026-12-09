<script setup lang="ts">
import {lastPatrolRoute,rememberPatrolRoute,observedPatrolRoute,defaultPatrolRoute} from './patrolRoutePreference'
import { computed, inject, onMounted, onUnmounted, provide, ref, watch } from 'vue'
import { consoleKey } from './store'
import { request, recordStart, recordStop, recordStatus, recordFiles, recordSync } from './api'
import type { TaskMode, TaskAction } from './types'
import VideoPanel from './VideoPanel.vue'
import OperatorSettings from './OperatorSettings.vue'
import MapWorkspace from './MapWorkspace.vue'
import HandheldDock from './HandheldDock.vue'
import { layoutKey } from './layout'
import RouteEditor from './RouteEditor.vue'
import MapTools from './MapTools.vue'
import SchedulePanel from './SchedulePanel.vue'
import DockCoordinates from './DockCoordinates.vue'
import { createRouteEditor,routeEditorKey } from './routeEditor'
import { isAutonomousRoute } from './routeModel'
import { workbenchTools } from './sections.js'
import { routesForMap } from './routeMaps'
import { patrolDockText, readPatrolDock, samePatrolDock } from './patrolDock'
import { scheduleMotionBlock } from './patrolSchedule'
import type { WorkbenchMapCatalog } from '../workbench/useWorkbenchMapCatalog'
const layout=inject(layoutKey,ref<'cockpit'|'handheld'>('cockpit'))
const mainView=ref<'video'|'map'>('video')
const mapVisited=ref(false)
function showWorkspace(value:'video'|'map') {mainView.value=value;if(value==='map')mapVisited.value=true;panel.value=null;confirmed.value=false;editor.state.adding=false}

const props = defineProps<{ view: string; requestedRouteId?: string; editRoutes?: boolean; focusDock?: boolean; mapCatalog: WorkbenchMapCatalog | null; mapCatalogError?: string }>()
const videoAvailable = computed(() => props.view === 'video')
type Tool = 'tasks' | 'maps' | 'rfid' | 'detections' | 'sensors' | 'routes' | 'schedule'
const panel = ref<Tool | null>(null)
const toolTitles = { tasks: '巡检任务', maps: '地图管理', rfid: 'RFID 设置', detections: '检测设置', sensors: '传感器状态设置',routes:'路线与点位编辑',schedule:'周期巡检' }
function toggleTool(tool: Tool) { if(tool!=='routes')editor.state.adding=false;if(tool==='maps'){mainView.value='map';mapVisited.value=true};panel.value = panel.value === tool ? null : tool; confirmed.value = false }
const store = inject(consoleKey)!
const mapCatalog = computed(() => props.mapCatalogError ? null : props.mapCatalog)
const editor=createRouteEditor(store,mapCatalog);provide(routeEditorKey,editor)
const customMotion=ref(false)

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
      if (st.name) {
        await recordSync()
        // 回传是异步的, 稍后再刷新一次列表
        window.setTimeout(() => void refreshRecordFiles(), 4000)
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
  // 录制中每 2 秒刷新大小; 未录制时 10 秒一次兜底
  recTimer = window.setInterval(() => { void refreshRecord() }, 2000)
})
onUnmounted(() => { if (recTimer) window.clearInterval(recTimer) })
function openEditor(){if(!editor.state.draft&&selectedRoute.value)editor.load(selectedRoute.value);panel.value='routes';confirmed.value=false}
function pickRoutePoints(){mainView.value='map';mapVisited.value=true}
const selectedRouteId = ref(lastPatrolRoute())
const routeChosenManually=ref(false)
const serverPatrolRoute=ref('')
onMounted(async()=>{try{serverPatrolRoute.value=(await request<{routeId:string}>('/api/patrol/last-route'))?.routeId||''}catch{/* Keep the existing selection if the preference cannot be read. */}})
const mode = ref<TaskMode>('PATROL')
const confirmed = ref(false)
const checkingPatrol = ref(false)
const patrolError = ref('')
const routeError = computed(() => store.routes.error || store.routeMaps.error || props.mapCatalogError)
const eligibleRoutes = computed(() => store.routes.stale || store.routeMaps.stale ? []
  : routesForMap(store.routes.data, store.routeMaps.data, mapCatalog.value?.activeId || ''))
const selectedRoute = computed(() => eligibleRoutes.value.find(r => r.id === selectedRouteId.value))
const dockMapId = computed(() => mode.value === 'CHARGE' ? selectedRoute.value?.points[0]?.mapId
  : props.focusDock ? selectedRoute.value?.points.at(-1)?.mapId : undefined)
const dockCoordinates = ref<HTMLElement | null>(null)
watch(() => props.focusDock, focus => { if (focus) mode.value = 'PATROL' }, { immediate: true })
watch(() => props.focusDock && selectedRoute.value?.id === props.requestedRouteId ? dockCoordinates.value : null, card => {
  if (!card) return
  card.focus({ preventScroll: true })
  card.scrollIntoView({ block: 'start', inline: 'nearest' })
}, { flush: 'post' })
const fresh = computed(() => !store.health.stale && !store.robot.stale && !store.routes.stale && !store.task.stale && store.robot.data?.reachable && !store.robot.data?.stale && store.now - store.robot.updatedAt < 15000)
const blocked = computed(() => {
  if(store.configuration.uncertain)return '上次保存结果未知，请先读取服务器版本核对'
  if(store.mapSession.data?.mapping)return '建图中，请先停止并保存地图'
  const scheduleBlock=scheduleMotionBlock(store.schedule.data);if(scheduleBlock)return scheduleBlock
  if(store.directOperation.uncertain)return '上次直接控制结果未确认，请先现场核对'
  if (store.settingsOperation.pending) return '设置正在应用，请等待完成'
  if (store.settingsOperation.uncertain) return '上次设置结果未确认，请先在对应设置中核对'
  if (store.busy) return '正在等待控制请求结果，请勿重复提交'
  if (store.pendingLaunch) return '上一启动请求结果未确认，请先用同一幂等请求核对，禁止创建新任务'
  if (!fresh.value) return '状态未就绪或已陈旧，禁止使用旧数据启动任务'
  if (!store.health.data?.controlEnabled) return '后端控制开关未开启'
  if (store.task.data && !['FAILED', 'CANCELED', 'SUCCEEDED'].includes(store.task.data.status)) return '已有活动任务，请先处理当前任务'
  if (!selectedRoute.value) return '请选择已保存的巡检路线'
  if (!selectedRoute.value.points.length) return '路线没有点位，请打开路线编辑添加'
  if(selectedRoute.value.points.some(point=>point.pointInfo===3))return '含旧物理充电终点，请在编辑器明确转换为末点充电任务并核对桩位后保存'
  if(selectedRoute.value.points.some(point=>point.pointTask?.approachSpeed!=null&&point.pointTask.approachSpeed!==1))return '人员接近仅允许继承或低速，请修改该任务参数'
  if(mode.value==='PATROL'&&!customMotion.value&&!isAutonomousRoute(selectedRoute.value))return '路线包含自定义点位参数，请明确勾选按点位参数执行'
  if (!confirmed.value) return '请确认现场安全条件'
  return ''
})
watch([selectedRouteId, mode,customMotion,()=>selectedRoute.value?.version], () => { confirmed.value = false })
watch(()=>store.dockPreview?.revision,()=>{confirmed.value=false})
let appliedRequest = ''
watch(() => props.requestedRouteId, () => { appliedRequest = ''; routeChosenManually.value = false })
watch([eligibleRoutes,()=>store.routes.data,()=>store.task.data,serverPatrolRoute,()=>props.requestedRouteId],([routes,allRoutes,task,,requested])=>{
  if (requested && requested !== appliedRequest) {
    const route = allRoutes?.find(item => item.id === requested)
    if (route && routes.some(item => item.id === requested)) {
      appliedRequest = requested
      selectedRouteId.value = requested
      routeChosenManually.value = true
      if (props.editRoutes && !editor.state.dirty) editor.load(route)
      return
    }
  }
  const observed=observedPatrolRoute(routes,task)
  if(observed&&task&&['RUNNING','PAUSED'].includes(task.status)){rememberPatrolRoute(observed);serverPatrolRoute.value=observed}
  if(!routeChosenManually.value||!routes.some(r=>r.id===selectedRouteId.value))selectedRouteId.value=defaultPatrolRoute(routes,task,serverPatrolRoute.value)
},{immediate:true})
watch([() => props.view, () => props.editRoutes], ([view, editRoutes]) => {
  confirmed.value = false
  editor.state.adding = false
  panel.value = view === 'tasks' && editRoutes ? 'routes'
    : Object.hasOwn(workbenchTools, view) ? (workbenchTools as Partial<Record<string, Tool>>)[view] ?? null : null
  if (view !== 'video') {
    mainView.value = 'map'
    mapVisited.value = true
  } else {
    mainView.value = 'video'
  }
}, { immediate: true })
const coordinate = (value: number | undefined) => Number.isFinite(value) ? value!.toFixed(2) : '—'
const statusLabel = (status: string | undefined) => ({ RUNNING: '运行中', PAUSED: '已暂停', SUCCEEDED: '已完成', FAILED: '失败', CANCELED: '已取消', CREATED: '已创建', INITIALIZED: '已初始化' }[status || ''] || status || '待命')
async function launch() {
  if (blocked.value || checkingPatrol.value) return
  const route = selectedRoute.value!
  const autonomous = !customMotion.value
  patrolError.value = ''
  if (mode.value === 'CHARGE') {
    const dock = store.dockPreview
    const detail = dock ? `\n接近位置 X ${dock.x.toFixed(3)} / Y ${dock.y.toFixed(3)} 米。` : ''
    if (!window.confirm(`确认启动一键充电「${route.name}」？请确认通道已清空、急停可用且操作员在场。${detail}`)) return
    confirmed.value = false
    await store.launch(route.id, 'CHARGE', true, autonomous)
    return
  }

  const mapKey = mapCatalog.value?.activeId || ''
  checkingPatrol.value = true
  try {
    let dock = await readPatrolDock(route, mapKey)
    const motion = autonomous ? '低速自主巡检' : '按点位参数巡检'
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!window.confirm(`确认开始${motion}「${route.name}」？\n地图 ${mapKey}。请确认通道已清空、急停可用且操作员在场。${patrolDockText(dock)}`)) return
      await store.refresh()
      if (!mapKey || blocked.value || mode.value !== 'PATROL' || selectedRoute.value?.id !== route.id
        || selectedRoute.value.version !== route.version || mapCatalog.value?.activeId !== mapKey
        || !customMotion.value !== autonomous) throw new Error('地图、路线或巡检状态已更新，请重新核对')
      const current = await readPatrolDock(route, mapKey)
      if (!samePatrolDock(dock, current)) {
        dock = current
        continue
      }
      confirmed.value = false
      await store.launch(route.id, 'PATROL', true, autonomous, { dockCoordinateRevision: current?.revision, mapKey, routeVersion: route.version, faceRecordedDock: true })
      return
    }
    throw new Error('充电位置再次变化，请重新点击启动核对末点朝向')
  } catch (reason) { patrolError.value = reason instanceof Error ? reason.message : String(reason) }
  finally { checkingPatrol.value = false }
}
async function act(action: TaskAction) {
  const task = store.task.data
  if (!task || store.task.stale || store.busy) return
  const label = { pause: '暂停', resume: '继续', cancel: '取消' }[action]
  if (!window.confirm(`确认${label}任务 ${task.id}？${action === 'resume' ? '\n继续任务可能产生机器人运动，请确认现场安全。' : ''}`)) return
  await store.act(task.id, action)
}
async function retryLaunch() {
  const pending = store.pendingLaunch
  if (!pending || !fresh.value || store.busy) return
  if (window.confirm(`确认核对/重试上一启动请求？\n路线：${pending.routeId}；模式：${pending.mode}\n使用原幂等键，可能继续完成原启动。请重新确认现场通道清空、急停可用且操作员在场。`)) await store.retryLaunch()
}
const taskControlsBlocked = computed(() => store.busy || store.directOperation.uncertain || store.task.stale || !fresh.value || !store.health.data?.controlEnabled)
const resumeBlock=computed(()=>{
  if(store.configuration.uncertain)return '配置写入结果未知，请先核对'
  if(store.mapSession.data?.mapping)return '建图中，不能继续巡检'
  return scheduleMotionBlock(store.schedule.data)||(store.settingsOperation.pending||store.settingsOperation.uncertain?'设置请求尚未确认':'')
})
function chargePanel() {mode.value='CHARGE';panel.value='tasks';confirmed.value=false;editor.state.adding=false}
</script>

<template>
  <div class="cockpit" :class="{ 'has-tool': panel, 'handheld-cockpit':layout==='handheld' }">
  <VideoPanel :map-visible="mainView==='map'" :video-available="videoAvailable" @workspace="showWorkspace"><MapWorkspace v-if="mapVisited" :route-mode="panel==='routes'"/></VideoPanel>
  <nav class="tool-rail" aria-label="操作工具"><button data-testid="tool-tasks" :aria-pressed="panel === 'tasks'" @click="toggleTool('tasks')"><span>⌖</span>巡检任务</button><button data-testid="tool-routes" :aria-pressed="panel==='routes'" @click="openEditor"><span>⌁</span>路线编辑</button><button data-testid="tool-schedule" :aria-pressed="panel==='schedule'" @click="toggleTool('schedule')"><span>◷</span>周期巡检</button><button data-testid="tool-rfid" :aria-pressed="panel === 'rfid'" @click="toggleTool('rfid')"><span>▤</span>RFID设置</button><button data-testid="tool-detections" :aria-pressed="panel === 'detections'" @click="toggleTool('detections')"><span>◎</span>检测设置</button><button data-testid="tool-sensors" :aria-pressed="panel === 'sensors'" @click="toggleTool('sensors')"><span>◈</span>传感器状态</button><button data-testid="tool-maps" :aria-pressed="panel === 'maps'" @click="toggleTool('maps')"><span>▧</span>地图管理</button></nav>
  <aside v-if="panel" class="tool-drawer" :class="{'route-editor-drawer':panel==='routes','map-tools-drawer':panel==='maps'}" :aria-label="toolTitles[panel]"><header class="drawer-heading"><h1>{{ toolTitles[panel] }}</h1><button data-testid="tool-close" aria-label="关闭工具面板" @click="panel = null; confirmed = false;editor.state.adding=false"><span>✕</span></button></header><div class="drawer-body">

  <div v-if="store.operationError" class="notice error" role="alert">控制请求失败：{{ store.operationError }}。若超时或连接中断，结果可能未知；请先刷新任务状态，勿直接重复启动。</div>
  <div v-if="store.operationMessage" class="notice success" role="status">{{ store.operationMessage }}</div>
  <div v-if="store.pendingLaunch && !store.busy" class="notice warning">上一启动结果未确认（{{ store.pendingLaunch.routeId }} / {{ store.pendingLaunch.mode }}）。会话刷新仍保留原请求，未创建新的启动键。<button :disabled="!fresh" @click="retryLaunch">核对 / 重试同一请求</button></div>

  <template v-if="panel === 'tasks'">
    <p class="hint">按已保存路线探索巡检（PATROL），不是无地图自主探索。先选路线，再确认现场并启动。</p>
    <p v-if="store.robot.error" class="notice error">机器人：{{ store.robot.error }} · 保留上次数据，不代表当前设备状态。</p>
    <div class="work-grid">
      <section class="panel"><div class="panel-title"><span class="section-index">01</span><h2>任务控制</h2><span class="tag">显式启动</span></div>
        <label class="field">巡检地图 <strong>{{ mapCatalog?.activeId || '未读取到活动地图' }}</strong></label>
        <label class="field">巡检路线<select v-model="selectedRouteId" data-testid="route-select" :disabled="store.busy || !eligibleRoutes.length" @change="routeChosenManually=true"><option value="">{{ store.routes.loading || store.routeMaps.loading ? '正在读取路线…' : '请选择路线' }}</option><option v-for="route in eligibleRoutes" :key="route.id" :value="route.id">{{ route.name }} · v{{ route.version }}</option></select></label>
        <p v-if="routeError" class="error-text">{{ routeError }}</p><p v-else-if="mapCatalog?.activeId && !store.routes.loading && !store.routeMaps.loading && !eligibleRoutes.length" class="muted">当前地图暂无路线。可在路线编辑中创建路线或设置已有路线的所属地图。</p>
        <label class="field">任务模式<select v-model="mode" :disabled="store.busy"><option value="PATROL">避障巡检 · 整条路线</option><option value="CHARGE">一键充电 · 地图标定点</option></select></label>
        <label v-if="mode==='PATROL'" class="site-confirm"><input v-model="customMotion" data-testid="custom-motion" type="checkbox" :disabled="store.busy"><span>按点位参数执行<small>保留直线/楼梯、速度、姿态及朝向；不自动改成平地低速</small></span></label>
        <p class="hint">巡检不默认回桩；充电使用地图已保存的标定。</p>
        <section v-if="dockMapId !== undefined" id="dock-coordinates" ref="dockCoordinates" tabindex="-1" aria-label="回充接近点核对">
          <DockCoordinates :map-id="dockMapId" />
        </section>
        <label class="site-confirm"><input v-model="confirmed" data-testid="site-confirm" type="checkbox" :disabled="store.busy"><span><strong>现场安全条件已确认</strong><small>通道清空，急停可用，操作员在场</small></span></label>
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
        <button @click="openEditor">编辑路线与点位</button><button @click="toggleTool('schedule')">设置周期执行</button>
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
        <div class="subheading">任务事件 <small>来自当前任务快照，最新在前</small></div><ol v-if="store.task.data?.events.length" class="events"><li v-for="(event, index) in [...store.task.data.events].reverse().slice(0, 60)" :key="index"><span class="event-dot"></span><code>{{ event }}</code></li></ol><p v-else class="muted">暂无任务事件</p>
      </section>
    </div>
    <section class="panel route-summary"><div class="panel-title"><h2>路线快照</h2><span class="muted">仅查看，不修改已保存路线</span></div><template v-if="selectedRoute"><p>{{ selectedRoute.name }} · {{ selectedRoute.points.length }} 个点位 · 版本 {{ selectedRoute.version }}</p><div class="table-scroll"><table><thead><tr><th>点位</th><th>地图</th><th>X / Y (m)</th><th>到点动作</th></tr></thead><tbody><tr v-for="point in selectedRoute.points" :key="point.sequence"><td>{{ point.sequence + 1 }}</td><td>{{ point.mapId }}</td><td class="mono">{{ coordinate(point.x) }} / {{ coordinate(point.y) }}</td><td>{{ point.pointTask?.action || 'NONE' }}</td></tr></tbody></table></div></template><p v-else class="empty">请选择路线查看点位</p></section>
  </template>

  <MapTools v-if="panel==='maps'" @open-map="showWorkspace('map')"/>

  <OperatorSettings v-if="panel === 'rfid' || panel === 'detections' || panel === 'sensors'" :kind="panel === 'detections' ? 'detection' : panel" />
  <RouteEditor v-if="panel==='routes'" :map-catalog-error="mapCatalogError" @pick="pickRoutePoints" @saved="id=>{selectedRouteId=id;routeChosenManually=true}"/>
  <SchedulePanel v-if="panel==='schedule'" :active-map-key="mapCatalog?.activeId" />
  </div></aside>
  <div v-if="!panel && (store.operationError || store.pendingLaunch)" class="cockpit-alert" role="alert">{{ store.operationError || '上一启动结果未确认' }}<button @click="toggleTool('tasks')">查看任务</button></div>
  <HandheldDock v-if="layout==='handheld'" :main-view="mainView" :video-available="videoAvailable" @workspace="showWorkspace" @tool="toggleTool" @charge="chargePanel"/>
  </div>
</template>
<style scoped>
@media (min-width: 1000px) {
  .map-tools-drawer { width: clamp(360px, 29vw, 440px); }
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
