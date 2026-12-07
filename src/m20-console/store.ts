import { reactive, watch, type InjectionKey } from 'vue'
import {rememberPatrolRoute} from './patrolRoutePreference'
import { HttpError, request, requestId, startTask, taskAction } from './api'
import { createPoller, createResource } from './polling'
import { createDirectControl } from './directControl'
import { createConfigurationControl } from './configuration'
import type { RfidConnection } from './rfidFeedback'
import type { MapSession,PatrolSchedule,DockPreview } from './types'
import type { Health, Robot, Route, Task, MapMetadata, MapOption, Video, Rfid, Person, TaskMode, TaskAction, DetectionStreams, HelmetAlert } from './types'

interface PendingLaunch { routeId: string; mode: TaskMode; key: string;autonomousPatrol?:boolean;dockCoordinateRevision?:number }
export type SettingsKind = 'rfid' | 'detection' | 'scan'
function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) }
function cameraFlags(value: unknown) { return object(value) && ['front', 'rear', 'lowlight'].every(key => typeof value[key] === 'boolean') }
function validSettings(kind: SettingsKind, value: unknown) {
  if (!object(value)) return false
  if (kind === 'rfid') return typeof value.enabled === 'boolean' && typeof value.serverManaged === 'boolean'
  if (kind === 'detection') return typeof value.yolo === 'boolean' && cameraFlags(value.cameras) && cameraFlags(value.detectorReady)
  return typeof value.id === 'string' && !!value.id && typeof value.deviceId === 'string' && typeof value.state === 'string' && typeof value.expiresAt === 'string'
}
const pendingStorageKey = 'm20-v2-pending-launch'
function restorePending(): PendingLaunch | null {
  try { const value = JSON.parse(sessionStorage.getItem(pendingStorageKey) || 'null'); return value && typeof value.routeId === 'string' && typeof value.key === 'string' && ['PATROL', 'CHARGE'].includes(value.mode) ? value : null } catch { return null }
}
export function createConsoleStore() {
  const state = reactive({
    health: createResource<Health>(), robot: createResource<Robot>(), routes: createResource<Route[]>(), task: createResource<Task>(),
    map: createResource<MapMetadata>(), maps: createResource<MapOption[]>(), video: createResource<Video>(), detections: createResource<DetectionStreams>(), rfid: createResource<Rfid>(), people: createResource<Person[]>(),
    mapSession:createResource<MapSession>(),schedule:createResource<PatrolSchedule>(),rfidConnection:createResource<RfidConnection>(),
    busy: false, operationError: '', operationMessage: '', refreshing: false, now: Date.now(), pendingLaunch: restorePending(),dockPreview:null as DockPreview|null,
    helmetAlert: null as HelmetAlert | null,
    settingsOperation: { pending: false, uncertain: false, kind: null as SettingsKind | null, error: '', message: '', version: 0 },
  })
  // Read acknowledgment belongs to the console session, not a particular page.
  // Object IDs are reused across frames; include source timestamps in event identity.
  let alertWatermark = -Infinity
  const seenAtWatermark = new Set<string>()
  const stopAlerts = watch(() => state.detections.data, snapshot => {
    const items = snapshot?.items?.filter(item => item.safetyStatus === 'NO_HELMET' && Number.isFinite(Date.parse(item.receivedAt)))
      .sort((a,b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt)) || []
    if (!items.length) return
    const newest = Date.parse(items[0]!.receivedAt)
    if (newest < alertWatermark) return
    if (newest > alertWatermark) { alertWatermark = newest; seenAtWatermark.clear() }
    const events = items.filter(item => Date.parse(item.receivedAt) === newest)
      .map(item => ({item,key:JSON.stringify([item.camera,item.id,item.observedAt,item.receivedAt])}))
    const unseen = events.find(event => !seenAtWatermark.has(event.key))
    events.forEach(event => seenAtWatermark.add(event.key))
    if (unseen) state.helmetAlert = {...unseen,acknowledged:false}
  }, {flush:'sync'})
  let disposed = false
  const stopDockPreview = watch(()=>JSON.stringify([state.maps.data?.filter(m=>m.active).map(m=>m.id).sort(),state.maps.stale,state.mapSession.data?.mapping]),()=>{state.dockPreview=null},{flush:'sync'})
  const direct = createDirectControl(state, () => disposed)
  const config=createConfigurationControl(state,()=>disposed,()=>direct.directOperation.uncertain)
  let readController: AbortController | undefined
  // Serialize read batches. A mutation invalidates pending task reads before writing.
  async function refresh() {
    if (state.refreshing || disposed) return
    state.refreshing = true
    state.now = Date.now()
    const controller = readController = new AbortController()
    async function load<T>(resource: ReturnType<typeof createResource<T>>, path: string) {
      const version = resource.version
      try { const data = await request<T>(path, { signal: controller.signal }); if (!disposed) resource.accept(data, version) }
      catch (error) { if (!disposed) resource.fail(error, version) }
    }
    try {
      await Promise.all([
        load(state.health, '/api/system/health'), load(state.robot, '/api/robot/status'), load(state.routes, '/api/routes'),
        ...(state.busy ? [] : [load(state.task, '/api/tasks/active')]),
        load(state.map, '/api/map/metadata'), load(state.maps, '/api/map/available'), load(state.video, '/api/system/video'), load(state.detections, '/api/detections'),
        load(state.rfid, '/api/rfid/status'), load(state.rfidConnection, '/api/rfid/scans/current'), load(state.people, '/api/rfid/people'),
        load(state.mapSession,'/api/internal/session'),load(state.schedule,'/api/patrol/schedule'),
      ])
    } finally { state.refreshing = false; state.now = Date.now() }
  }
  const poller = createPoller(refresh, 3000)
  let checkedScanVersion = -1
  let checkedScanIdle = false
  let checkedScanAt = 0
  // This lock belongs to the console session. Drawer disposal never cancels a
  // dispatched write or drops uncertainty about whether the backend accepted it.
  async function writeSettings(kind: SettingsKind, payload?: unknown) {
    if (disposed || state.busy || direct.directOperation.uncertain || config.configuration.uncertain || state.pendingLaunch || state.settingsOperation.pending || state.settingsOperation.uncertain) return null
    if (kind !== 'scan' && state.task.data && !['FAILED', 'CANCELED', 'SUCCEEDED'].includes(state.task.data.status)) return null
    const operation = state.settingsOperation
    state.busy = true; operation.pending = true; operation.kind = kind; operation.error = ''; operation.message = ''; operation.version++
    try {
      const path = kind === 'scan' ? '/api/rfid/scans' : kind === 'rfid' ? '/api/rfid/auto-scan' : '/api/detections/armed'
      const value = await request(path, { method: 'POST', ...(kind === 'scan' ? {} : { body: JSON.stringify(payload) }) })
      if (!validSettings(kind, value)) throw new Error('写入响应字段缺失或类型错误')
      operation.message = kind === 'scan' ? '读卡请求已下发，不等于已读到标签；请查看读卡反馈。' : '已应用后端返回的设置；实际设备状态请以下方反馈为准。'
      return value
    } catch (error) {
      operation.uncertain = !(error instanceof HttpError) || error.status >= 500 || error.status === 408
      const detail = error instanceof Error ? error.message : String(error)
      operation.error = operation.uncertain ? `${detail}。写入结果未知，请重新读取对应状态并核对反馈；不要重复下发。` : detail
      return null
    } finally { operation.pending = false; state.busy = false }
  }
  function confirmSettingsRead(kind: SettingsKind, value: unknown, readVersion: number | null) {
    const operation = state.settingsOperation
    if (readVersion === null || operation.version !== readVersion || operation.pending || !operation.uncertain || operation.kind !== kind) return
    if (kind === 'scan') {
      // The POST did not yield a trustworthy job ID. The current-job endpoint
      // has no request correlation key, so even a completed job cannot prove
      // that this particular request completed. Report it without unlocking.
      checkedScanIdle = false
      if (!object(value) || typeof value.online !== 'boolean' || (value.job !== null && !validSettings('scan', value.job))) return
      const job = object(value.job) ? value.job : null
      operation.message = job ? `扫描任务反馈：${job.id} · ${job.state}` : '当前未返回扫描任务'
      checkedScanVersion = operation.version
      checkedScanIdle = !job || ['COMPLETED', 'TIMEOUT'].includes(String(job.state))
      checkedScanAt = Date.now()
      if (!operation.error.includes('无法确认')) operation.error += ' 无法确认当前任务与本次请求的关联，保留操作锁；请通过设备侧核对，不要重复下发。'
      return
    }
    if (!validSettings(kind, value)) return
    operation.uncertain = false; operation.error = ''; operation.message = '已重新读取对应设置，请核对当前值；此前请求结果不视为成功确认。'
  }
  function canReleaseUncertainScan() {
    const operation = state.settingsOperation
    const now = Date.now()
    return !disposed && !!operation.message && operation.kind === 'scan' && operation.uncertain && !operation.pending && !state.busy && !state.pendingLaunch
      && checkedScanVersion === operation.version && checkedScanIdle && now - checkedScanAt <= 15000
      && !state.task.stale && !state.task.error && !state.task.loading && (!state.task.data || ['FAILED', 'CANCELED', 'SUCCEEDED'].includes(state.task.data.status))
      && !state.health.stale && !state.health.error && state.health.data?.status === 'UP' && now - state.health.updatedAt <= 15000
      && !state.robot.stale && !state.robot.error && !!state.robot.data?.reachable && !state.robot.data.stale && now - state.robot.updatedAt <= 15000
  }
  function releaseUncertainScan(confirmed: boolean) {
    if (!confirmed || !canReleaseUncertainScan()) return false
    state.settingsOperation.uncertain = false
    state.settingsOperation.error = `此前未知原因（人工解除等待不表示成功）：${state.settingsOperation.error.replace('保留操作锁', '此前保留操作锁')}`
    state.settingsOperation.message += '。已在设备侧核对并人工解除等待；仅确认当前无运行扫码，不等于读卡通过，原请求仍无法关联。'
    return true
  }
  async function control(run: () => Promise<Task | null>) {
    if (state.busy || disposed) return
    state.busy = true; state.operationError = ''; state.operationMessage = ''; state.task.invalidate()
    try {
      const task = await run()
      if (!disposed) { state.task.accept(task); state.operationMessage = '后端已接受请求；实际执行状态请以下方任务及机器人反馈为准。' }
    } catch (error) {
      if (!disposed) { state.operationError = error instanceof Error ? error.message : String(error); state.task.fail(error) }
    } finally { if (!disposed) { state.busy = false; void refresh() } }
  }
  async function sendLaunch(pending: PendingLaunch) {
    return control(async () => {
      try {
        const result = await startTask(pending.routeId, pending.mode, true, pending.key,pending.autonomousPatrol??pending.mode==='PATROL',pending.dockCoordinateRevision)
        if (!result) throw new Error('启动请求未返回任务，结果未知')
        if(pending.mode==='PATROL')rememberPatrolRoute(pending.routeId)
        state.pendingLaunch = null
        sessionStorage.removeItem(pendingStorageKey)
        return result
      } catch (error) {
        // Network errors, timeouts and 5xx may occur after the command was accepted.
        // Only a definite client rejection allows a new launch key.
        if (error instanceof HttpError && error.status >= 400 && error.status < 500 && error.status !== 408) {
          state.pendingLaunch = null; sessionStorage.removeItem(pendingStorageKey)
        }
        throw error
      }
    })
  }
  return Object.assign(state, {
    ...direct,
    ...config,
    async selectMap(id:string){
      const result=await config.writeConfiguration(()=>request('/api/map/selected/'+encodeURIComponent(id),{method:'PUT'}),false,'map-preview')
      if(result.ok)await refresh()
      return result
    },
    refresh,
    writeSettings,
    confirmSettingsRead,
    canReleaseUncertainScan,
    releaseUncertainScan,
    start() { poller.start() },
    stop() { disposed = true; poller.stop(); readController?.abort(); stopAlerts();stopDockPreview() },
    acknowledgeHelmetAlert() { if (state.helmetAlert) state.helmetAlert.acknowledged = true },
    async launch(routeId: string, mode: TaskMode, confirmed: boolean,autonomousPatrol=true) {
      if (state.busy || direct.directOperation.uncertain || config.configuration.uncertain || state.mapSession.data?.mapping || state.schedule.data?.enabled || state.schedule.data?.state==='STARTING' || state.settingsOperation.pending || state.settingsOperation.uncertain || state.pendingLaunch || disposed || !confirmed || !routeId) return
      const needsDock=mode==='CHARGE'||state.routes.data?.find(r=>r.id===routeId)?.points.some(p=>p.pointTask?.action==='CHARGE')
      const pending = { routeId, mode, key: requestId(),autonomousPatrol,...(needsDock&&state.dockPreview?{dockCoordinateRevision:state.dockPreview.revision}:{}) }
      try { sessionStorage.setItem(pendingStorageKey, JSON.stringify(pending)) } catch { state.operationError = '无法保存幂等请求，已阻止启动；请启用浏览器会话存储后重试'; return }
      state.pendingLaunch = pending
      await sendLaunch(pending)
    },
    retryLaunch() { if (state.pendingLaunch && !state.busy && !direct.directOperation.uncertain && !config.configuration.uncertain && !state.mapSession.data?.mapping && !state.schedule.data?.enabled && state.schedule.data?.state!=='STARTING' && !state.settingsOperation.pending && !state.settingsOperation.uncertain && !disposed) return sendLaunch(state.pendingLaunch) },
    act(id: string, action: TaskAction) { if(action==='resume'&&(direct.directOperation.uncertain||config.configuration.uncertain||state.mapSession.data?.mapping||state.schedule.data?.enabled||state.schedule.data?.state==='STARTING'||state.settingsOperation.pending||state.settingsOperation.uncertain))return;return control(() => taskAction(id, action, requestId())) },
  })
}
export const consoleKey: InjectionKey<ReturnType<typeof createConsoleStore>> = Symbol('console')
