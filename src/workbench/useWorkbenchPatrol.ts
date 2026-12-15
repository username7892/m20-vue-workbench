import { chargingBlock, routeFeatureBlock } from '../m20-console/patrolReadiness'
import { computed, ref, shallowRef, watch, nextTick, type Ref } from 'vue'
import { telemetryIssue } from '../m20-console/deviceDiagnostics'
import { request } from '../m20-console/api'
import { PatrolDockError, patrolDockText, readPatrolDock, samePatrolDock } from '../m20-console/patrolDock'
import { createPoller } from '../m20-console/polling'
import { isAutonomousRoute } from '../m20-console/routeModel'
import { scheduleReadBlock, verified } from '../m20-console/capabilities'
import { matchesRouteBinding } from '../m20-console/routeMaps'
import { scheduleMotionBlock } from '../m20-console/patrolSchedule'
import type { createConsoleStore } from '../m20-console/store'
import type { Route, Task, TaskAction } from '../m20-console/types'

const terminal = new Set(['SUCCEEDED', 'FAILED', 'CANCELED', 'CANCELLED'])
const fresh = (resource: { stale: boolean; updatedAt: number }) => !resource.stale && Date.now() - resource.updatedAt < 15000
const actionLabels = { pause: '暂停', resume: '继续', cancel: '取消' }
type PreflightAction = 'refresh' | 'relocate' | 'routes' | 'mapping' | 'details'
const issue = (reason: string, action?: PreflightAction) => ({ reason, action })

export interface PatrolSnapshot { task: Task; mapKey: string }
export function useWorkbenchPatrol(
  store: ReturnType<typeof createConsoleStore>,
  maps: { activeId: Ref<string>; revision: Ref<string | null | undefined>; routes: Ref<Route[]>; blocked: () => boolean; refresh: () => Promise<void> },
  previous: PatrolSnapshot | null,
) {
  const snapshot = shallowRef<PatrolSnapshot | null>(previous)
  const checking = ref(false)
  const acting = ref<TaskAction | null>(null)
  const error = ref('')
  const actionError = ref('')
  const preflightRouteId = ref('')
  const preflightRefreshing = ref(false)
  const active = computed(() => {
    const task = store.task.data
    return task && !terminal.has(task.status) ? task : null
  })
  const pending = computed(() => store.pendingLaunch)
  const busy = computed(() => checking.value || acting.value !== null || store.busy)
  const feedback = computed(() => actionError.value || error.value || store.operationError)
  const dockNeedsReadback = computed(() => store.configuration.uncertain && store.configuration.scope.startsWith('dock:'))

  const needsReview = computed(() => Boolean(store.directOperation.uncertain || store.configuration.uncertain
    || store.settingsOperation.uncertain || scheduleMotionBlock(store.schedule.data) || scheduleReadBlock(store.schedule)))

  function clearStartFeedback() {
    error.value = ''
    actionError.value = ''
  }

  watch([() => store.task.data, () => store.task.stale, () => store.task.updatedAt], ([task, stale], _, onCleanup) => {
    if (stale) return
    if (task) {
      const rememberedMap = snapshot.value?.task.id === task.id ? snapshot.value.mapKey : ''
      const boundHere = maps.routes.value.some(route => route.id === task.route?.id)
      snapshot.value = { task, mapKey: rememberedMap || (boundHere ? maps.activeId.value : '') }
      return
    }
    const previous = snapshot.value
    if (!previous || terminal.has(previous.task.status)) return
    // The active endpoint returns 204 once the task ends.
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    void request<Task>('/api/tasks/' + encodeURIComponent(previous.task.id), { signal: controller.signal })
      .then(result => {
        if (!controller.signal.aborted && result?.id === previous.task.id && terminal.has(result.status)) {
          snapshot.value = { task: result, mapKey: previous.mapKey }
        }
      })
      .catch(() => { /* The next successful status poll can retry the read. */ })
  })

  function controlIssue(routeId: string, duringCheck = false) {
    if (checking.value && !duringCheck) return issue('正在核对巡检状态')
    const robot = store.robot.data
    const scheduleError = scheduleReadBlock(store.schedule)
    const reason = store.directBlock()
    if (reason) {
      if (store.busy || store.directOperation.pending || pending.value || store.settingsOperation.pending) return issue(reason)
      if (store.mapSession.data?.mapping && !store.directOperation.uncertain && !store.configuration.uncertain
        && !scheduleMotionBlock(store.schedule.data)) return issue(reason, 'mapping')
      if (needsReview.value && (store.directOperation.uncertain || store.configuration.uncertain
        || store.settingsOperation.uncertain || store.health.data?.status === 'UP')) return issue(reason, 'details')
      return issue(reason, 'refresh')
    }
    if (scheduleError) return issue(scheduleError, 'details')
    if (!fresh(store.health) || !fresh(store.robot) || !fresh(store.task) || !store.health.data?.controlEnabled || !robot?.reachable || robot.stale) return issue('正在确认机器人和任务状态', 'refresh')
    if (robot.hardwareEmergencyStop !== 0) return issue('请先核对实机急停状态')
    if (!robot.localizationReady) return issue('实机定位未就绪，请在当前地图上确认位姿', 'relocate')
    if (!robot.navigationReady) return issue('实机导航未就绪，请等待导航服务恢复', 'refresh')
    if (robot.chargeState !== 0) return issue(chargingBlock(robot.chargeState), 'refresh')
    if (store.mapSession.data?.mapping !== false) return issue('请先核对建图状态', 'mapping')
    if (maps.blocked() || !maps.activeId.value || ![store.maps, store.mapSession, store.schedule, store.routes, store.routeMaps].every(fresh)) return issue('等待地图和巡检配置同步', 'refresh')
    const activeMaps = store.maps.data?.filter(map => map.active) ?? []
    if (activeMaps.length !== 1 || activeMaps[0]!.id !== maps.activeId.value) return issue('等待 GOS 确认活动地图，请核对当前地图', 'refresh')
    if (!routeId) return maps.routes.value.length ? issue('请选择巡检路线') : issue('当前地图暂无巡检路线', 'routes')
    const route = maps.routes.value.find(item => item.id === routeId)
    if (!route?.points.length) return issue('当前地图上没有可执行的所选路线', 'routes')
    if (!matchesRouteBinding(route, store.routeMaps.data, maps.activeId.value, maps.revision.value)) return issue('所属地图待同步，请核对路线版本', 'routes')
    const unavailable = routeFeatureBlock(route, verified.charge)
    if (unavailable) return issue(unavailable, 'routes')
    if (route.points.some(point => point.pointInfo === 3)) return issue('请在路线编辑中转换旧充电终点后启动', 'routes')
    if (route.points.some(point => point.pointTask?.approachSpeed != null && point.pointTask.approachSpeed !== 1)) return issue('请在路线编辑中将人员接近速度设为低速或继承', 'routes')
    return null
  }

  const dockTarget = computed(() => {
    if (active.value || pending.value || controlIssue(preflightRouteId.value)) return ''
    const route = maps.routes.value.find(item => item.id === preflightRouteId.value)
    return route?.points.at(-1)?.pointTask?.action === 'CHARGE' ? JSON.stringify([maps.activeId.value, route.id, route.version]) : ''
  })
  const dockCheck = shallowRef<{ target: string; problem: ReturnType<typeof issue> | null } | null>(null)
  let activeCheck: { target: string; controller: AbortController; promise: Promise<void> } | null = null

  function refreshDock() {
    const target = dockTarget.value
    if (!target) return Promise.resolve()
    if (activeCheck?.target === target) return activeCheck.promise
    const route = maps.routes.value.find(item => item.id === preflightRouteId.value)
    if (!route) return Promise.resolve()
    const controller = new AbortController()
    const promise = readPatrolDock(route, maps.activeId.value, controller.signal)
      .then(() => {
        if (!controller.signal.aborted && target === dockTarget.value) dockCheck.value = { target, problem: null }
      })
      .catch(reason => {
        if (controller.signal.aborted || target !== dockTarget.value) return
        dockCheck.value = { target, problem: reason instanceof PatrolDockError
          ? issue(reason.message, reason.action) : issue('暂时无法读取当前地图的充电位置，请刷新巡检状态', 'refresh') }
      })
      .finally(() => { if (activeCheck?.controller === controller) activeCheck = null })
    activeCheck = { target, controller, promise }
    return promise
  }

  watch(dockTarget, (target, _, onCleanup) => {
    dockCheck.value = null
    if (!target) return
    const poller = createPoller(refreshDock, 5000)
    poller.start()
    onCleanup(() => {
      poller.stop()
      if (activeCheck?.target === target) {
        activeCheck.controller.abort()
        activeCheck = null
      }
    })
  }, { immediate: true })

  const preflight = computed(() => {
    const blocked = controlIssue(preflightRouteId.value)
    if (blocked) return blocked
    if (!dockTarget.value) return null
    if (dockCheck.value?.target !== dockTarget.value) return issue('正在核对当前地图的充电位置')
    return dockCheck.value.problem
  })

  function selectPreflightRoute(routeId: string) { preflightRouteId.value = routeId }

  async function refreshPreflight() {
    if (preflightRefreshing.value) return
    preflightRefreshing.value = true
    try {
      await Promise.all([maps.refresh(), store.refresh()])
      await refreshDock()
    } finally { preflightRefreshing.value = false }
  }

  const taskForDisplay = computed(() => active.value ?? (snapshot.value && terminal.has(snapshot.value.task.status) ? snapshot.value.task : null))
  const taskStatus = computed(() => {
    const task = taskForDisplay.value
    if (!task) return ''
    if (task.status === 'SUCCEEDED') return task.events?.some(event => /(?:^|:)CHARGING_CONFIRMED$/.test(event)) ? '已确认充电' : '巡检已完成'
    if (active.value && !fresh(store.task)) return '任务状态待确认'
    if (task.status === 'FAILED') return '巡检失败'
    if (task.status === 'CANCELED' || task.status === 'CANCELLED') return '巡检已取消'
    if (task.status === 'PAUSED') return '已暂停'
    const returning = task.returningToDock ?? task.route?.points?.[task.currentPointIndex]?.pointInfo === 3
    if (returning) {
      if (telemetryIssue(store, store.now)) return '回桩状态待核对'
      return store.robot.data?.chargeState === 2 ? '充电确认中' : '正在回桩'
    }
    return task.status === 'RUNNING' ? '巡检中' : '正在准备巡检'
  })

  function actionBlock(action: TaskAction, duringAction = false) {
    const task = active.value
    if (!task || !fresh(store.task)) return '任务状态待确认，请刷新巡检状态'
    if (busy.value && !duringAction || store.busy || store.directOperation.pending) return '正在等待控制请求结果'
    if (store.directOperation.uncertain) return '上次直接控制结果待核对'
    const robot = store.robot.data
    if (!fresh(store.health) || store.health.data?.status !== 'UP' || !store.health.data.controlEnabled
      || !fresh(store.robot) || !robot?.reachable || robot.stale) return '设备或控制服务状态待确认，请刷新巡检状态'
    if (action === 'pause' && task.status !== 'RUNNING') return '任务运行后才可暂停'
    if (action === 'resume') {
      void store.now
      const reading = telemetryIssue(store, Date.now())
      if (reading) return reading
      if (task.status !== 'PAUSED') return '任务暂停后才可继续'
      if (store.pendingLaunch) return '上次启动请求待核对'
      if (store.configuration.uncertain || store.settingsOperation.pending || store.settingsOperation.uncertain) return '上次设置结果待核对'
      const scheduleBlock = scheduleReadBlock(store.schedule) || scheduleMotionBlock(store.schedule.data)
      if (scheduleBlock) return scheduleBlock
      if (!fresh(store.mapSession) || !fresh(store.schedule) || store.mapSession.data?.mapping !== false) return '请确认建图已停止、巡检状态已同步'
      if (!fresh(store.maps) || !fresh(store.routes) || !fresh(store.routeMaps) || maps.blocked()) return '地图或路线状态待确认，请刷新巡检状态'
      const gosMaps = store.maps.data?.filter(map => map.active)
      if (!maps.activeId.value || gosMaps?.length !== 1 || gosMaps[0]?.id !== maps.activeId.value
        || !matchesRouteBinding(task.route, store.routeMaps.data, maps.activeId.value, maps.revision.value)
        || !maps.routes.value.some(route => route.id === task.route?.id && route.version === task.route?.version)) {
        return '当前任务的地图或路线版本已变化，请核对后再继续'
      }
      if (!verified.charge && task.route?.points?.some(point => point.pointTask?.action === 'CHARGE')) return '当前后端未验证回桩充电'
      if (robot.hardwareEmergencyStop !== 0 || robot.chargeState !== 0 || !robot.localizationReady || !robot.navigationReady) return '请核对急停与充电状态，等待定位和导航就绪'
    }
    return ''
  }

  async function act(action: TaskAction) {
    const task = active.value
    if (!task || actionBlock(action)) return
    const caution = action === 'resume' ? '\n继续任务会恢复运动。请确认通道已清空、急停可用且操作员在场。' : ''
    if (!window.confirm(`确认${actionLabels[action]}巡检「${task.route?.name || task.id}」？${caution}`)) return
    const current = store.beginOperation()
    const mapKey = maps.activeId.value
    const mapRevision = maps.revision.value
    acting.value = action
    clearStartFeedback()
    try {
      if (action === 'resume') {
        await Promise.all([maps.refresh(), store.refreshFresh()])
        if (!current()) return
        await nextTick()
        if (!current()) return
        if (mapKey !== maps.activeId.value || mapRevision !== maps.revision.value || task.route?.id !== active.value?.route?.id || task.route?.version !== active.value?.route?.version) {
          actionError.value = '地图或路线已变化，请核对当前任务'
          return
        }
      }
      if (active.value?.id !== task.id) { actionError.value = '活动任务已变化，请核对当前任务'; return }
      const reason = actionBlock(action, true)
      if (reason) { actionError.value = reason; return }
      if (current()) await store.act(task.id, action, mapRevision)
    } catch (reason) {
      if (current()) actionError.value = reason instanceof Error ? reason.message : String(reason)
    } finally { acting.value = null }
  }

  async function start(routeId: string) {
    if (controlIssue(routeId)) return
    const route = maps.routes.value.find(item => item.id === routeId)!
    const mapKey = maps.activeId.value
    const mapRevision = maps.revision.value
    const autonomous = isAutonomousRoute(route)
    const current = store.beginOperation()
    const stillSelected = () => preflightRouteId.value === routeId && maps.activeId.value === mapKey && maps.revision.value === mapRevision
      && maps.routes.value.find(item => item.id === routeId)?.version === route.version
      && matchesRouteBinding(route, store.routeMaps.data, mapKey, mapRevision)
    checking.value = true
    clearStartFeedback()
    try {
      let dock = await readPatrolDock(route, mapKey)
      if (!current()) return
      if (!stillSelected() || controlIssue(routeId, true)) throw new Error('地图、路线或设备状态已变化，请重新确认')
      const motion = autonomous ? '按低速自主导航执行' : '按保存的点位参数执行，请核对直线、楼梯和避障设置'
      for (let attempt = 0; attempt < 2; attempt++) {
        const updated = attempt ? '充电位置记录已更新，请核对末点朝向。\n' : ''
        if (!window.confirm(`${updated}确认开始巡检「${route.name}」？\n当前地图 ${mapKey} · ${route.points.length} 个点位\n${motion}。${patrolDockText(dock)}\n请确认通道已清空、急停可用且操作员在场。`)) return

        await Promise.all([maps.refresh(), store.refreshFresh()])
        if (!current()) return
        await nextTick()
        if (!current()) return
        if (!stillSelected()) throw new Error('地图或巡检路线已更新，请重新选择后启动')
        const currentDock = await readPatrolDock(route, mapKey)
        if (!current()) return
        if (!stillSelected()) throw new Error('地图或巡检路线已更新，请重新选择后启动')
        const blocked = controlIssue(routeId, true)
        if (blocked) throw new Error(blocked.reason)
        if (dock?.revision !== currentDock?.revision || !samePatrolDock(dock, currentDock)) {
          dock = currentDock
          continue
        }
        snapshot.value = null
        await store.launch(routeId, 'PATROL', true, autonomous, { dockCoordinateRevision: currentDock?.revision, mapKey, mapRevision: mapRevision ?? undefined, routeVersion: route.version, faceRecordedDock: true })
        return
      }
      throw new Error('充电位置再次变化，请重新点击「开始巡检」核对末点朝向')
    } catch (reason) {
      if (current()) error.value = reason instanceof Error ? reason.message : String(reason)
    } finally {
      checking.value = false
    }
  }

  return { snapshot, active, pending, busy, checking, feedback, clearStartFeedback, start, needsReview,
    preflight, selectPreflightRoute, preflightRefreshing, refreshPreflight, taskForDisplay, taskStatus, acting, actionBlock, act,
    dockNeedsReadback }
}
