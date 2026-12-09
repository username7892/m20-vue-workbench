import { computed, ref, shallowRef, watch, nextTick, type Ref } from 'vue'
import { request } from '../m20-console/api'
import { patrolDockText, readPatrolDock, samePatrolDock } from '../m20-console/patrolDock'
import { isAutonomousRoute } from '../m20-console/routeModel'
import type { createConsoleStore } from '../m20-console/store'
import type { Route, Task } from '../m20-console/types'

const terminal = new Set(['SUCCEEDED', 'FAILED', 'CANCELED', 'CANCELLED'])
const fresh = (resource: { stale: boolean; updatedAt: number }) => !resource.stale && Date.now() - resource.updatedAt < 15000

export interface PatrolSnapshot { task: Task; mapKey: string }
export function useWorkbenchPatrol(
  store: ReturnType<typeof createConsoleStore>,
  maps: { activeId: Ref<string>; routes: Ref<Route[]>; blocked: () => boolean; refresh: () => Promise<void> },
  previous: PatrolSnapshot | null,
) {
  const snapshot = shallowRef<PatrolSnapshot | null>(previous)
  const checking = ref(false)
  const checkingLaunch = ref(false)
  const idleLaunchKey = ref('')
  const launchReviewMessage = ref('')
  const error = ref('')
  const active = computed(() => {
    const task = store.task.data
    return task && !terminal.has(task.status) ? task : null
  })
  const pending = computed(() => store.pendingLaunch)
  const busy = computed(() => checking.value || checkingLaunch.value || store.busy)
  const canCheckPending = computed(() => Boolean(pending.value && !busy.value && store.canCheckLaunch(pending.value.key)))
  const canDismissPending = computed(() => canCheckPending.value && pending.value?.key === idleLaunchKey.value
    && fresh(store.task) && store.task.data === null)
  const feedback = computed(() => error.value || store.operationError)
  const dockNeedsReadback = computed(() => store.configuration.uncertain && store.configuration.scope.startsWith('dock:'))

  function clearStartFeedback() {
    error.value = ''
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

  function block(routeId: string, retry = false, duringCheck = false) {
    if (checkingLaunch.value) return '正在核对上次启动请求'
    if (checking.value && !duringCheck) return '正在核对巡检状态'
    const robot = store.robot.data
    if (!retry) {
      const reason = store.directBlock()
      if (reason) return reason
    } else if (store.busy || store.directOperation.pending || store.directOperation.uncertain || store.configuration.uncertain
      || store.settingsOperation.pending || store.settingsOperation.uncertain || store.schedule.data?.enabled
      || store.schedule.data?.state === 'STARTING' || store.mapSession.data?.mapping) return '控制状态暂不可用'
    if (!fresh(store.health) || !fresh(store.robot) || !fresh(store.task) || !store.health.data?.controlEnabled || !robot?.reachable || robot.stale) return '正在确认机器人和任务状态'
    if (!robot.localizationReady || !robot.navigationReady) return '等待实机定位和导航就绪'
    if (robot.hardwareEmergencyStop !== 0) return '请先核对实机急停状态'
    if (maps.blocked() || !maps.activeId.value || ![store.maps, store.mapSession, store.schedule, store.routes, store.routeMaps].every(fresh)) return '等待地图和巡检配置同步'
    const activeMaps = store.maps.data?.filter(map => map.active) ?? []
    if (activeMaps.length !== 1 || activeMaps[0]!.id !== maps.activeId.value) return '等待 GOS 确认活动地图'
    if (!routeId) return '请选择巡检路线'
    const route = maps.routes.value.find(item => item.id === routeId)
    if (!route?.points.length) return '当前地图上没有可执行的所选路线'
    if (route.points.some(point => point.pointInfo === 3)) return '请在路线编辑中转换旧充电终点后启动'
    if (route.points.some(point => point.pointTask?.approachSpeed != null && point.pointTask.approachSpeed !== 1)) return '请在路线编辑中将人员接近速度设为低速或继承'
    return ''
  }

  async function start(routeId: string) {
    if (block(routeId)) return
    const route = maps.routes.value.find(item => item.id === routeId)!
    const mapKey = maps.activeId.value
    const autonomous = isAutonomousRoute(route)
    checking.value = true
    launchReviewMessage.value = ''
    clearStartFeedback()
    try {
      let dock = await readPatrolDock(route, mapKey)
      const motion = autonomous ? '按低速自主导航执行' : '按保存的点位参数执行，请核对直线、楼梯和避障设置'
      for (let attempt = 0; attempt < 2; attempt++) {
        const updated = attempt ? '充电位置记录已更新，请核对末点朝向。\n' : ''
        if (!window.confirm(`${updated}确认开始巡检「${route.name}」？\n当前地图 ${mapKey} · ${route.points.length} 个点位\n${motion}。${patrolDockText(dock)}\n请确认通道已清空、急停可用且操作员在场。`)) return

        await Promise.all([maps.refresh(), store.refresh()])
        const currentDock = await readPatrolDock(route, mapKey)
        await nextTick()
        if (maps.activeId.value !== mapKey || maps.routes.value.find(item => item.id === routeId)?.version !== route.version) {
          throw new Error('地图或巡检路线已更新，请重新选择后启动')
        }
        const reason = block(routeId, false, true)
        if (reason) throw new Error(reason)
        if (!samePatrolDock(dock, currentDock)) {
          dock = currentDock
          continue
        }
        snapshot.value = null
        await store.launch(routeId, 'PATROL', true, autonomous, { dockCoordinateRevision: currentDock?.revision, mapKey, routeVersion: route.version, faceRecordedDock: true })
        return
      }
      throw new Error('充电位置再次变化，请重新点击「开始巡检」核对末点朝向')
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : String(reason)
    } finally {
      checking.value = false
    }
  }

  const retryBlock = computed(() => {
    const launch = pending.value
    if (!launch || launch.mode !== 'PATROL' || !launch.mapKey || launch.mapKey !== maps.activeId.value) return '请到巡检控制核对上次任务'
    if (!store.canCheckLaunch(launch.key)) return '上次启动仍在处理'
    if (launch.routeVersion !== maps.routes.value.find(route => route.id === launch.routeId)?.version) return '路线已更新，请核对上次巡检'
    if (active.value && active.value.route?.id !== launch.routeId) return '已有其他巡检任务'
    return block(launch.routeId, true)
  })

  async function retry() {
    if (retryBlock.value || !window.confirm('使用原请求核对或重试上次巡检？请重新确认现场通道和急停条件。')) return
    checking.value = true
    idleLaunchKey.value = ''
    launchReviewMessage.value = ''
    try {
      const launch = pending.value
      await Promise.all([maps.refresh(), store.refresh()])
      await nextTick()
      if (!launch || launch.mapKey !== maps.activeId.value || launch.routeVersion !== maps.routes.value.find(route => route.id === launch.routeId)?.version
        || block(launch.routeId, true, true)) {
        error.value = '地图或巡检状态已更新，请重新核对上次巡检'
        return
      }
      clearStartFeedback()
      await store.retryLaunch()
    } finally {
      checking.value = false
    }
  }

  async function reviewPendingLaunch() {
    const launch = pending.value
    if (!launch || !canCheckPending.value) return
    checkingLaunch.value = true
    idleLaunchKey.value = ''
    launchReviewMessage.value = ''
    try {
      const task = await store.checkLaunch(launch.key)
      if (!task) idleLaunchKey.value = launch.key
      launchReviewMessage.value = task
        ? `GOS 当前有任务「${task.route?.name || task.id}」，请先在巡检控制中核对。`
        : 'GOS 当前没有活动任务。现场确认机器狗已停止后，可以放弃上次启动请求。'
    } catch (reason) {
      launchReviewMessage.value = reason instanceof Error ? reason.message : String(reason)
    } finally { checkingLaunch.value = false }
  }

  async function dismissPendingLaunch() {
    const launch = pending.value
    if (!launch || !canDismissPending.value
      || !window.confirm('现场确认机器狗已经停止？放弃上次启动请求会清除本页的等待记录。')) return
    checkingLaunch.value = true
    idleLaunchKey.value = ''
    try {
      if (await store.dismissLaunch(launch.key, true)) {
        clearStartFeedback()
        launchReviewMessage.value = '已放弃上次启动请求。可重新选择路线并开始巡检。'
      } else {
        launchReviewMessage.value = '任务状态已变化，请重新核对上次请求。'
      }
    } catch (reason) {
      launchReviewMessage.value = reason instanceof Error ? reason.message : String(reason)
    } finally { checkingLaunch.value = false }
  }

  return { snapshot, active, pending, busy, checking, feedback, clearStartFeedback, block, start, retry, retryBlock,
    checkingLaunch, canCheckPending, canDismissPending, launchReviewMessage, reviewPendingLaunch, dismissPendingLaunch,
    dockNeedsReadback }
}
