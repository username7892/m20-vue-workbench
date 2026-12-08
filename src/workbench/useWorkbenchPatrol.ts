import { computed, ref, shallowRef, watch, nextTick, type Ref } from 'vue'
import { request } from '../m20-console/api'
import { getDockCalibration, saveDockCalibration, type DockPose } from '../m20-console/dockCalibration'
import { isAutonomousRoute } from '../m20-console/routeModel'
import type { createConsoleStore } from '../m20-console/store'
import type { Route, Task } from '../m20-console/types'
import type { WorkbenchOdometry } from './useWorkbenchOdometry'

const terminal = new Set(['SUCCEEDED', 'FAILED', 'CANCELED', 'CANCELLED'])
const fresh = (resource: { stale: boolean; updatedAt: number }) => !resource.stale && Date.now() - resource.updatedAt < 15000

export interface PatrolSnapshot { task: Task; mapKey: string }
interface DockReview { routeId: string; routeVersion: number; mapKey: string; mapId: number }

interface DockCoordinates {
  coordinates: {
    revision: number; generation: number; requiresConfirmation: boolean; mapKey?: string | null; source: string
    confirmedPose: DockPose | null
  }
  savedApproach: DockPose | null
}

type PatrolDock = Pick<DockCoordinates['coordinates'], 'revision' | 'generation' | 'mapKey' | 'source'> & { pose: DockPose | null }

function sameDockTarget(a: PatrolDock, b: PatrolDock) {
  if (a.mapKey !== b.mapKey || a.generation !== b.generation || a.source !== b.source) return false
  const pose = a.pose, current = b.pose
  if (!pose || !current) return pose === current
  return pose.mapId === current.mapId && pose.x === current.x && pose.y === current.y && pose.z === current.z && pose.yaw === current.yaw
}

function getDockCoordinates(mapId: number) {
  return request<DockCoordinates>('/api/dock-coordinates?mapId=' + mapId)
}

export function useWorkbenchPatrol(
  store: ReturnType<typeof createConsoleStore>,
  maps: { activeId: Ref<string>; routes: Ref<Route[]>; blocked: () => boolean; refresh: () => Promise<void>; pose: () => WorkbenchOdometry | null },
  previous: PatrolSnapshot | null,
) {
  const snapshot = shallowRef<PatrolSnapshot | null>(previous)
  const checking = ref(false)
  const checkingLaunch = ref(false)
  const idleLaunchKey = ref('')
  const launchReviewMessage = ref('')
  const error = ref('')
  const dockReview = shallowRef<DockReview | null>(null)
  const settingDock = ref(false)
  const dockSetupError = ref('')
  const dockSetupMessage = ref('')
  const active = computed(() => {
    const task = store.task.data
    return task && !terminal.has(task.status) ? task : null
  })
  const pending = computed(() => store.pendingLaunch)
  const busy = computed(() => checking.value || checkingLaunch.value || settingDock.value || store.busy)
  const canCheckPending = computed(() => Boolean(pending.value && !busy.value && store.canCheckLaunch(pending.value.key)))
  const canDismissPending = computed(() => canCheckPending.value && pending.value?.key === idleLaunchKey.value
    && fresh(store.task) && store.task.data === null)
  const feedback = computed(() => error.value || store.operationError)
  const dockReviewRouteId = computed(() => dockReview.value?.mapKey === maps.activeId.value ? dockReview.value.routeId : '')
  const dockSetupBlock = computed(() => dockReview.value ? dockSetupReason(dockReview.value) : '')
  const dockNeedsReadback = computed(() => store.configuration.uncertain && store.configuration.scope.startsWith('dock:'))

  function clearStartFeedback() {
    error.value = ''
    dockReview.value = null
    dockSetupError.value = ''
    dockSetupMessage.value = ''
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
    if (settingDock.value) return '正在设置回充接近点'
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

  async function readPatrolDock(route: Route, review: DockReview): Promise<PatrolDock> {
    const { mapKey, mapId } = review
    const data = await getDockCoordinates(mapId)
    const dock = data?.coordinates
    if (!dock || dock.requiresConfirmation !== false || !Number.isSafeInteger(dock.revision) || dock.mapKey && dock.mapKey !== mapKey) {
      dockReview.value = review
      throw new Error('请先在巡检控制中核对当前地图的回充接近点')
    }
    const legacy = route.returnToDock?.mapId === mapId ? route.returnToDock : null
    const pose = dock.confirmedPose ?? data?.savedApproach ?? (legacy ? { ...legacy, z: legacy.z ?? 0 } : null)
    if (dock.source === 'CHARGING_OFFSET' && !dock.confirmedPose
      || pose && (pose.mapId !== mapId || ![pose.x, pose.y, pose.z, pose.yaw].every(Number.isFinite))) {
      dockReview.value = review
      throw new Error('当前回充接近点不可用，请核对当前地图的回充接近点')
    }
    return { revision: dock.revision, generation: dock.generation, mapKey: dock.mapKey, source: dock.source, pose }
  }

  async function start(routeId: string) {
    if (block(routeId)) return
    const route = maps.routes.value.find(item => item.id === routeId)!
    const mapKey = maps.activeId.value
    const charge = route.points.find(point => point.pointTask?.action === 'CHARGE')
    const review = charge ? { routeId, routeVersion: route.version, mapKey, mapId: charge.mapId } : null
    const autonomous = isAutonomousRoute(route)
    checking.value = true
    launchReviewMessage.value = ''
    clearStartFeedback()
    try {
      let dock = review ? await readPatrolDock(route, review) : null
      const motion = autonomous ? '按低速自主导航执行' : '按保存的点位参数执行，请核对直线、楼梯和避障设置'
      for (let attempt = 0; attempt < 2; attempt++) {
        const pose = dock?.pose
        const dockText = pose
          ? `\n末点回充接近点 X ${pose.x.toFixed(3)} / Y ${pose.y.toFixed(3)} / Z ${pose.z.toFixed(3)} 米，朝向 ${(pose.yaw * 180 / Math.PI).toFixed(1)}°。`
          : dock ? '\n末点将执行回充，请确认地图标定点和接近通道。' : ''
        const updated = attempt ? '回充接近点已更新，请核对以下坐标。\n' : ''
        if (!window.confirm(`${updated}确认开始巡检「${route.name}」？\n当前地图 ${mapKey} · ${route.points.length} 个点位\n${motion}。${dockText}\n请确认通道已清空、急停可用且操作员在场。`)) return

        await Promise.all([maps.refresh(), store.refresh()])
        const currentDock = review ? await readPatrolDock(route, review) : null
        await nextTick()
        if (maps.activeId.value !== mapKey || maps.routes.value.find(item => item.id === routeId)?.version !== route.version) {
          throw new Error('地图或巡检路线已更新，请重新选择后启动')
        }
        const reason = block(routeId, false, true)
        if (reason) throw new Error(reason)
        if (dock && currentDock && !sameDockTarget(dock, currentDock)) {
          dock = currentDock
          continue
        }
        snapshot.value = null
        await store.launch(routeId, 'PATROL', true, autonomous, { dockCoordinateRevision: currentDock?.revision, mapKey, routeVersion: route.version })
        return
      }
      throw new Error('回充接近点再次变化，请重新点击「开始巡检」核对最新坐标')
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : String(reason)
    } finally {
      checking.value = false
    }
  }

  function dockSetupReason(review: DockReview) {
    const reason = store.configurationBlock()
    if (reason) return reason
    const activeMaps = store.maps.data?.filter(map => map.active)
    const route = maps.routes.value.find(item => item.id === review.routeId)
    if (dockReview.value !== review || maps.blocked() || maps.activeId.value !== review.mapKey
      || ![store.maps, store.routes, store.routeMaps].every(fresh) || activeMaps?.length !== 1 || activeMaps[0]?.id !== review.mapKey
      || route?.version !== review.routeVersion || route.points.find(point => point.pointTask?.action === 'CHARGE')?.mapId !== review.mapId) {
      return '活动地图或巡检路线已变化，请重新选择后核对'
    }
    if (!Number.isSafeInteger(review.mapId) || review.mapId < 0) return '回充点的地图编号无效'
    if (!fresh(store.mapSession) || !fresh(store.schedule) || store.mapSession.data?.mapping !== false) return '等待地图和任务状态确认'
    const robot = store.robot.data
    if (!fresh(store.robot) || !robot?.reachable || robot.stale || !robot.localizationReady) return '等待机器狗定位就绪'
    if (robot.chargeState !== 0) return '请先让机器狗离桩，停在回充接近点'
    const pose = maps.pose()
    if (!pose || pose.mapId !== review.mapKey || pose.frame !== 'map' || !pose.mapRevision || Date.now() - pose.receivedAt > 2500
      || !Number.isFinite(pose.receivedAt) || ![pose.x, pose.y, pose.z, pose.yaw].every(Number.isFinite) || Math.abs(pose.yaw) > Math.PI) {
      return '等待当前地图的实时位姿'
    }
    return ''
  }

  async function setDockApproach() {
    const review = dockReview.value
    if (!review || settingDock.value || checking.value || dockSetupReason(review)) return
    settingDock.value = true
    dockSetupError.value = ''
    const { mapId, mapKey } = review
    try {
      const [calibration, before] = await Promise.all([
        getDockCalibration(mapId), getDockCoordinates(mapId), maps.refresh(), store.refresh(),
      ])
      await nextTick()
      const reason = dockSetupReason(review)
      if (reason) throw new Error(reason)
      const beforeDock = before?.coordinates
      if (beforeDock?.mapKey !== mapKey || !Number.isSafeInteger(beforeDock.revision)) throw new Error('请等待服务器确认当前地图的回充坐标')
      const { x, y, z, yaw, mapRevision } = maps.pose()!
      const dock = { x, y, z, yaw, mapId }
      if (!window.confirm(`将机器狗当前位置设为回充接近点？\n地图 ${mapKey}\nX ${x.toFixed(3)} / Y ${y.toFixed(3)} / Z ${z.toFixed(3)} 米\n机头朝向 ${(yaw * 180 / Math.PI).toFixed(1)}°\n请确认机器狗已停在桩外的接近点，机头朝向正确。`)) return

      const [after] = await Promise.all([getDockCoordinates(mapId), maps.refresh(), store.refresh()])
      await nextTick()
      const beforeSave = dockSetupReason(review)
      if (beforeSave) throw new Error(beforeSave)
      const current = maps.pose()!
      if (current.mapRevision !== mapRevision || Math.hypot(current.x - x, current.y - y, current.z - z) > .05
        || Math.abs(Math.atan2(Math.sin(current.yaw - yaw), Math.cos(current.yaw - yaw))) > .05) {
        throw new Error('机器狗位置或朝向已变化，请停稳后重新核对')
      }
      const afterDock = after?.coordinates
      if (afterDock?.mapKey !== mapKey || afterDock.revision !== beforeDock.revision) {
        throw new Error('回充坐标已更新，请重新核对后设置')
      }
      const result = await store.writeConfiguration(async () => {
        await saveDockCalibration(dock, calibration?.version ?? 0)
        const verified = (await getDockCoordinates(mapId))?.coordinates
        const pose = verified?.confirmedPose
        if (!verified || verified.mapKey !== mapKey || verified.requiresConfirmation !== false || !Number.isSafeInteger(verified.revision) || verified.revision <= afterDock.revision
          || !pose || pose.mapId !== mapId || !(['x', 'y', 'z', 'yaw'] as const).every(key => Number.isFinite(pose[key]) && Math.abs(pose[key] - dock[key]) < 1e-4)) {
          throw new Error('回充接近点的保存结果待核对')
        }
        return verified
      }, false, 'dock:' + mapId)
      if (!result.ok) {
        dockSetupError.value = store.configuration.error || '设置回充接近点失败，请核对状态'
        return
      }
      clearStartFeedback()
      dockSetupMessage.value = '回充接近点已设置，可以开始巡检。'
    } catch (reason) {
      dockSetupError.value = reason instanceof Error ? reason.message : String(reason)
    } finally {
      settingDock.value = false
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

  return { snapshot, active, pending, busy, checking, feedback, dockReviewRouteId, clearStartFeedback, block, start, retry, retryBlock,
    checkingLaunch, canCheckPending, canDismissPending, launchReviewMessage, reviewPendingLaunch, dismissPendingLaunch,
    settingDock, dockSetupBlock, dockSetupError, dockSetupMessage, dockNeedsReadback, setDockApproach }
}
