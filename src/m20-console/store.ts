import { samePointActions } from '../shared/routeChecks.js'
import { chargingBlock, routeFeatureBlock } from './patrolReadiness'
import { reactive, watch, type InjectionKey } from 'vue'
import {rememberPatrolRoute} from './patrolRoutePreference'
import { HttpError, request, requestId, startTask, taskAction, taskRequest } from './api'
import { createPoller, createResource, type Resource } from './polling'
import { telemetryIssue } from './deviceDiagnostics'
import { createDirectControl } from './directControl'
import { createConfigurationControl } from './configuration'
import { createControlSession, type ReadScope } from './controlSession'
import { deployment, verified, scheduleReadBlock } from './capabilities'
import { matchesRouteBinding } from './routeMaps'
import { scheduleMotionBlock } from './patrolSchedule'
import { createSettingsOperations, initialSettingsState } from './settingsOperations'
export type { SettingsKind } from './settingsOperations'
import type { RfidConnection } from './rfidFeedback'
import { createRfidAccess } from './rfidAccess'
import { createAlertHistory, type RecentAlert } from './detectionStatus'
import type { MapSession,PatrolSchedule,DockPreview } from './types'
import type { Health, Robot, Route, RouteMapBinding, Task, MapMetadata, MapOption, Video, TaskMode, TaskAction, DetectionStreams } from './types'

interface LaunchOptions {
  mapRevision?: string
  dockCoordinateRevision?: number
  mapKey?: string
  routeVersion?: number
  faceRecordedDock?: boolean
}
interface PendingLaunch extends LaunchOptions {
  routeId: string
  mode: TaskMode
  key: string
  autonomousPatrol?: boolean
  dockMapId?: number
  backendId?: string
  deviceId?: string
  backendVersion?: string
  deviceVersion?: string
  request?: ReturnType<typeof taskRequest>
  malformed?: boolean
}
const fresh = (resource: Resource<unknown>) =>
  !resource.stale && !resource.loading && !resource.error && Date.now() - resource.updatedAt < 15000
const pendingStorageKey = 'm20-v2-pending-launch'
const sendingLaunches = reactive(new Set<string>())
function restorePending(): PendingLaunch | null {
  try {
    const raw = sessionStorage.getItem(pendingStorageKey)
    if (!raw) return null
    const value = JSON.parse(raw)
    if (value?.routeId && typeof value.routeId === 'string' && value.key && typeof value.key === 'string'
      && ['PATROL', 'CHARGE'].includes(value.mode)) return value
  } catch { /* Legacy and unreadable records must not authorize a second launch. */ }
  return { routeId: '未知路线', key: '未知请求', mode: 'PATROL', malformed: true }
}
export function createConsoleStore({ mapControlsOnly = false } = {}) {
  const health = reactive(createResource<Health>())
  const rfid = createRfidAccess()
  const session = createControlSession(health, mapControlsOnly ? 'map' : 'full')
  const state = Object.assign(session, reactive({
    health, robot: createResource<Robot>(), routes: createResource<Route[]>(), task: createResource<Task>(),
    routeMaps: createResource<RouteMapBinding[]>(),
    map: createResource<MapMetadata>(), maps: createResource<MapOption[]>(), video: createResource<Video>(), detections: createResource<DetectionStreams>(), rfid: rfid.reading,
    mapSession:createResource<MapSession>(),schedule:createResource<PatrolSchedule>(),rfidConnection:createResource<RfidConnection>(),
    busy: false, operationError: '', operationMessage: '', refreshing: false, now: Date.now(), pendingLaunch: restorePending(),dockPreview:null as DockPreview|null,
    helmetAlert: null as RecentAlert | null,
    ...initialSettingsState(),
  }))
  const readAlert = createAlertHistory()
  const stopAlerts = watch(() => state.detections.data, snapshot => {
    const next = readAlert(snapshot, Date.now())
    if (next) state.helmetAlert = next
  }, {flush:'sync'})
  let disposed = false
  const stopDockPreview = watch(()=>JSON.stringify([state.maps.data?.filter(m=>m.active).map(m=>m.id).sort(),state.maps.stale,state.mapSession.data?.mapping]),()=>{state.dockPreview=null},{flush:'sync'})
  const inactive = () => disposed || state.blocked()
  const direct = createDirectControl(state, inactive)
  const config = createConfigurationControl(state, inactive, () => direct.directOperation.uncertain)
  const { dispose: disposeSettings, ...settings } = createSettingsOperations(state, inactive,
    () => direct.directOperation.uncertain || config.configuration.uncertain, refreshFresh, rfid.reset)
  let readController: AbortController | undefined
  let readBatch: Promise<void> | undefined
  let polling = false
  let clock: ReturnType<typeof setInterval> | undefined

  function syncPendingLaunch() {
    if (!state.busy && !state.pendingLaunch) state.pendingLaunch = restorePending()
  }
  function refresh() {
    if (disposed || state.scope === 'paused') return Promise.resolve()
    if (!readBatch) readBatch = readStatus().finally(() => { readBatch = undefined })
    return readBatch
  }
  async function refreshFresh() {
    if (readBatch) await readBatch
    await refresh()
  }
  async function readStatus() {
    syncPendingLaunch()
    state.refreshing = true
    state.now = Date.now()
    const controller = readController = new AbortController()
    async function load<T>(resource: ReturnType<typeof createResource<T>>, path: string) {
      const version = resource.version
      try { const data = await request<T>(path, { signal: controller.signal }); if (!disposed && !controller.signal.aborted) resource.accept(data, version) }
      catch (error) { if (!disposed && !controller.signal.aborted) resource.fail(error, version) }
    }
    try {
      const reads = [
        load(state.health, '/api/system/health'), load(state.robot, '/api/robot/status'),
        ...(state.busy ? [] : [load(state.task, '/api/tasks/active')]),
        load(state.maps, '/api/map/available'),
        load(state.routes, '/api/routes'),load(state.routeMaps, '/api/workbench/route-maps'),
        load(state.mapSession,'/api/internal/session'),load(state.schedule,'/api/patrol/schedule'),
      ]
      if (state.scope === 'full') reads.push(
        load(state.map, '/api/map/metadata'), load(state.video, '/api/system/video'),
        load(state.detections, '/api/detections'), rfid.refresh(),
        ...(state.scanChecking ? [] : [load(state.rfidConnection, '/api/rfid/scans/current')]),
      )
      await Promise.all(reads)
    } finally { state.refreshing = false; state.now = Date.now() }
  }
  const poller = createPoller(refresh, 3000)
  function setScope(scope: ReadScope) {
    if (disposed) return
    if (state.scope !== scope) {
      state.invalidateOperations()
      state.scope = scope
      readController?.abort()
      rfid.reset()
      for (const resource of [state.health, state.robot, state.maps, state.map, state.routes, state.routeMaps,
        state.task, state.schedule, state.mapSession, state.video, state.detections, state.rfidConnection]) {
        resource.invalidate()
        resource.stale = true
      }
    }
    if (scope === 'paused') {
      polling = false
      clearInterval(clock)
      poller.stop()
      return
    }
    if (!polling) {
      polling = true
      // Keep expiry reactive even while a read is stalled. Submit checks use Date.now().
      clock = setInterval(() => { state.now = Date.now() }, 1000)
      const previous = readBatch
      poller.start()
      if (previous) void refreshFresh()
    } else if (readController?.signal.aborted) void refreshFresh()
  }
  function stop() {
    setScope('paused')
    disposed = true
    stopAlerts()
    stopDockPreview()
    disposeSettings()
  }
  async function control(run: () => Promise<Task | null>) {
    if (state.busy || inactive()) return
    state.busy = true; state.operationError = ''; state.operationMessage = ''; state.task.invalidate()
    try {
      const task = await run()
      if (!disposed) { state.task.accept(task); state.operationMessage = '后端已接受请求；实际执行状态请以下方任务及机器人反馈为准。' }
    } catch (error) {
      if (!disposed) {
        state.invalidateOperations()
        state.operationError = error instanceof Error ? error.message : String(error)
        state.task.fail(error)
      }
    } finally { if (!disposed) { state.busy = false; void refreshFresh() } }
  }
  async function sendLaunch(pending: PendingLaunch) {
    if (sendingLaunches.has(pending.key)) return
    sendingLaunches.add(pending.key)
    const run = async () => {
      try {
        if (!pending.request) throw new Error('原始请求记录不完整，请人工核对')
        const result = await startTask(pending.request, pending.key)
        if (!result?.id || !result.status || result.route?.id !== pending.routeId || result.route.version !== pending.routeVersion) {
          throw new Error('任务回执与原请求无法关联，请核对设备，禁止重复启动')
        }
        if(pending.mode==='PATROL')rememberPatrolRoute(pending.routeId)
        sessionStorage.removeItem(pendingStorageKey)
        state.pendingLaunch = null
        return result
      } catch (error) {
        // A conflict can describe an earlier write. Without a correlated
        // receipt it must not make a second launch key available.
        if (error instanceof HttpError && error.status >= 400 && error.status < 500 && ![408, 409].includes(error.status)) {
          sessionStorage.removeItem(pendingStorageKey)
          state.pendingLaunch = null
        }
        throw error
      }
    }
    try { await control(run) }
    finally { sendingLaunches.delete(pending.key) }
  }
  function canCheckLaunch(key: string) {
    return !inactive() && !state.busy && state.pendingLaunch?.key === key && !sendingLaunches.has(key)
  }
  async function checkLaunch(key: string) {
    syncPendingLaunch()
    if (!canCheckLaunch(key)) throw new Error('上次启动仍在处理或记录已变化，请稍后核对')
    const epoch = state.actionEpoch
    const current = await request<Task>('/api/tasks/active')
    syncPendingLaunch()
    if (state.actionEpoch !== epoch || !canCheckLaunch(key)) throw new Error('页面或启动记录已变化，请重新核对')
    if (current && (!current.id || !current.status)) throw new Error('任务状态响应不完整，请重新核对')
    state.task.invalidate()
    state.task.accept(current)
    return current
  }
  function launchTargetChanged() {
    const pending = state.pendingLaunch
    if (!pending) return false
    return (['deviceId', 'backendId', 'deviceVersion', 'backendVersion'] as const)
      .some(field => pending[field] !== undefined && pending[field] !== deployment[field])
  }
  async function dismissLaunch(key: string, confirmed: boolean) {
    const valid = state.beginOperation()
    const pending = state.pendingLaunch
    if (!confirmed || !pending || pending.malformed || launchTargetChanged() || await checkLaunch(key)) return false
    if (!valid() || !canCheckLaunch(key) || restorePending()?.key !== key || telemetryIssue(state, Date.now())) return false
    sessionStorage.removeItem(pendingStorageKey)
    state.pendingLaunch = null
    state.operationError = ''
    state.operationMessage = '已人工核对并解除本地等待，不表示任务成功、失败或取消。'
    return true
  }
  async function bindRouteMap(route: Route, mapKey: string, mapRevision: string, valid?: () => boolean) {
    if (valid && !valid()) throw new Error('页面或操作已变更，请重新核对所属地图')
    const result = await config.writeConfiguration(async () => {
      state.routeMaps.invalidate()
      state.routeMaps.stale = true
      const binding = await request<RouteMapBinding>('/api/workbench/route-maps/' + encodeURIComponent(route.id), {
        method: 'PUT', body: JSON.stringify({ mapKey, routeVersion: route.version, mapRevision }),
      }, 28000)
      if (!binding || !matchesRouteBinding(route, [binding], mapKey, mapRevision)) throw new Error('地图绑定响应无效，请重新读取')
      await refreshFresh()
      const current = state.routes.data?.find(r => r.id === route.id)
      if (!fresh(state.routes) || !fresh(state.routeMaps) || current?.version !== route.version || !samePointActions(route.points, current?.points)
          || !matchesRouteBinding(route, state.routeMaps.data, mapKey, mapRevision)) {
        throw new Error('路线版本、点位动作或地图绑定尚未同步，请读取服务器版本核对')
      }
    }, false, 'routes', { routeId: route.id, revision: route.version, mapKey })
    if (!result.ok) throw new Error(config.configuration.error)
  }
  function motionBlock() {
    const reason = direct.directBlock()
    if (reason) return reason
    if (state.picking) return '请先结束重定位点选'
    if (!fresh(state.mapSession) || state.mapSession.data?.mapping !== false) return '建图状态未知或正在建图'
    if (state.robot.data?.hardwareEmergencyStop !== 0) return '请核对实机急停状态'
    return chargingBlock(state.robot.data.chargeState)
  }
  function chargeBlock() {
    return !verified.charge ? '当前后端未验证回桩充电' : motionBlock()
  }
  function routeForLaunch(routeId: string, mapKey?: string, routeVersion?: number, mapRevision?: string | null) {
    if (!mapKey || ![state.routes, state.routeMaps, state.maps].every(fresh)) return null
    const active = state.maps.data?.filter(m => m.active)
    const route = state.routes.data?.find(r => r.id === routeId)
    if (!route?.points?.length || route.version !== routeVersion || active?.length !== 1 || active[0]?.id !== mapKey) return null
    return matchesRouteBinding(route, state.routeMaps.data, mapKey, mapRevision) ? route : null
  }
  async function launch(routeId: string, mode: TaskMode, confirmed: boolean, autonomousPatrol = true, options: LaunchOptions = {}) {
    syncPendingLaunch()
    if (!confirmed || !routeId || !['CHARGE','PATROL'].includes(mode)) return
    const blocked = mode === 'CHARGE' ? chargeBlock() : motionBlock()
    if (blocked) { state.operationError = blocked; return }
    const { mapKey, routeVersion, dockCoordinateRevision } = options
    const route = routeForLaunch(routeId, mapKey, routeVersion, options.mapRevision)
    if (!mapKey || !route || routeVersion === undefined) { state.operationError = '活动地图或路线绑定版本发生变化，请重新核对'; return }
    if (!state.robot.data?.localizationReady || !state.robot.data.navigationReady) { state.operationError = '定位或导航尚未就绪'; return }
    const unsupported = routeFeatureBlock(route, verified.charge)
    if (unsupported) { state.operationError = unsupported; return }
    const needsDock = mode === 'CHARGE' || route.points.some(point => point.pointTask?.action === 'CHARGE')
    const dockMapId = needsDock ? (mode === 'CHARGE' ? route.points[0] : route.points.at(-1))?.mapId : undefined
    if (needsDock && (!verified.charge || !Number.isSafeInteger(dockMapId) || !Number.isSafeInteger(dockCoordinateRevision))) {
      state.operationError = '回桩能力或桩位版本未确认'
      return
    }
    if (mode === 'CHARGE') {
      const dock = state.dockPreview
      if (!dock || dock.mapId !== dockMapId || dock.mapKey !== mapKey || dock.revision !== dockCoordinateRevision) {
        state.operationError = '充电接近点或版本发生变化，请重新核对'
        return
      }
    }
    const body = taskRequest(routeId, mode, autonomousPatrol, { mapKey, routeVersion, dockCoordinateRevision, dockMapId })
    const pending = {
      ...options, routeId, mode, key: requestId(), autonomousPatrol: body.autonomousPatrol, dockMapId,
      backendId: deployment.backendId, deviceId: deployment.deviceId, request: body,
      backendVersion: deployment.backendVersion, deviceVersion: deployment.deviceVersion,
    }
    try { sessionStorage.setItem(pendingStorageKey, JSON.stringify(pending)) }
    catch { state.operationError = '无法保存幂等请求，已阻止启动，请启用浏览器会话存储后重试'; return }
    state.pendingLaunch = pending
    await sendLaunch(pending)
  }
  function act(id: string, action: TaskAction, mapRevision?: string | null) {
    if (!fresh(state.task) || state.task.data?.id !== id) { state.operationError = '任务已变更，请重新核对'; return }
    if (action === 'resume') {
      const task = state.task.data
      const reason = telemetryIssue(state, Date.now()) || scheduleReadBlock(state.schedule) || scheduleMotionBlock(state.schedule.data)
      const mapKey = state.maps.data?.find(map => map.active)?.id
      if (reason || direct.directOperation.uncertain || config.configuration.uncertain || state.pendingLaunch ||
        state.settingsOperation.uncertain || !fresh(state.mapSession) || state.mapSession.data?.mapping !== false ||
        !fresh(state.health) || state.health.data?.controlEnabled !== true || !fresh(state.robot) || !state.robot.data?.reachable ||
        state.robot.data.stale || state.robot.data.hardwareEmergencyStop !== 0 || state.robot.data.chargeState !== 0 ||
        !state.robot.data.navigationReady || !state.robot.data.localizationReady || task.status !== 'PAUSED' ||
        (!verified.charge && task.route?.points?.some(point => point.pointTask?.action === 'CHARGE')) ||
        !routeForLaunch(task.route?.id, mapKey, task.route?.version, mapRevision)) {
        state.operationError = reason || '继续前请核对任务、设备和地图绑定状态'
        return
      }
    }
    return control(() => taskAction(id, action, requestId()))
  }
  return Object.assign(state, {
    ...direct,
    ...config,
    bindRouteMap,
    async selectMap(id: string) {
      const result = await config.writeConfiguration(() => request('/api/map/selected/' + encodeURIComponent(id), { method: 'PUT' }),
        false, 'map-preview', { mapKey: id })
      if (result.ok) await refreshFresh()
      return result
    },
    refresh, refreshFresh, setScope,
    resetRfidAccess: rfid.reset, observeRfidDetails: rfid.observeDetails,
    canCheckLaunch, checkLaunch, dismissLaunch, launchTargetChanged,
    ...settings,
    start() { setScope(mapControlsOnly ? 'map' : 'full') },
    stop,
    acknowledgeHelmetAlert(key = state.helmetAlert?.key) {
      if (state.helmetAlert && state.helmetAlert.key === key) state.helmetAlert.acknowledged = true
    },
    launch, act, chargeBlock,
    retryLaunch() { state.operationError = '尚未验证原请求去重有效期，仅支持只读核对和人工处理。' },
  })
}
export const consoleKey: InjectionKey<ReturnType<typeof createConsoleStore>> = Symbol('console')
