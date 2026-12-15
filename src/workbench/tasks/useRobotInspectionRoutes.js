import { configConflicts } from '../../shared/routeChecks.js'
import { verified } from '../../m20-console/capabilities'
import { computed, inject } from 'vue'
import { consoleKey } from '../../m20-console/store'
import { createRouteEditor } from '../../m20-console/routeEditor'
import { pointDefaults } from '../../m20-console/routeModel'
import { matchesRouteBinding, routeBindingIndex } from '../../m20-console/routeMaps'

const speedByName = { low: 1, medium: 0, high: 2 }
const statusByCode = { RUNNING: 'running', PAUSED: 'paused', SUCCEEDED: 'completed', CANCELED: 'terminated', FAILED: 'terminated' }

function pointConfig(point) {
  return {
    terrain: point.mode === 'STAIR' ? 'stairs' : 'flat',
    navigation: point.navigationMode === 0 ? 'straight' : 'autonomous',
    gait: point.gait === 0x3003 ? 'agile-stairs' : 'agile-flat',
    speed: Object.keys(speedByName).find(name => speedByName[name] === point.speed) ?? 'low',
    posture: point.manner === 1 ? 'reverse' : 'forward',
    obstacleAvoidance: point.obstacleMode !== 1,
  }
}

function routePoint(point, sequence, original, mapNumber) {
  const { config } = point
  return {
    ...pointDefaults(sequence),
    ...original,
    sequence,
    mapId: original?.mapId ?? mapNumber,
    x: point.x,
    y: point.y,
    mode: config.terrain === 'stairs' ? 'STAIR' : 'FLAT',
    navigationMode: config.navigation === 'straight' ? 0 : 1,
    gait: config.gait === 'agile-stairs' ? 0x3003 : 0x3002,
    speed: speedByName[config.speed],
    manner: config.posture === 'reverse' ? 1 : 0,
    obstacleMode: config.obstacleAvoidance ? 0 : 1,
  }
}

function readProblem(resource, label, now) {
  if (resource.error) return label + '读取失败 · ' + resource.error
  if (!resource.updatedAt && resource.loading) return '正在读取' + label
  if (resource.stale || !resource.updatedAt || now - resource.updatedAt >= 15000) return label + '已过期，请刷新核对'
  return ''
}

export function useRobotInspectionRoutes(enabled, catalog, localTasks, now) {
  const store = inject(consoleKey)

  const validRoutes = computed(() => {
    const data = store.routes.data
    return Array.isArray(data) && data.every(route => route?.id && Array.isArray(route.points) && route.points.every(Boolean))
      && new Set(data.map(route => route.id)).size === data.length
  })

  // A failed status read is not the same as a successful 204 (no active task).
  // Keep the three sources independent so names remain searchable during outages.
  function readProblems(time) {
    const active = store.task.data
    const routes = readProblem(store.routes, '巡检路线', time)
      || (!validRoutes.value ? '巡检路线数据异常，请刷新核对' : '')
    const bindings = readProblem(store.routeMaps, '地图绑定', time)
      || (!Array.isArray(store.routeMaps.data) ? '地图绑定数据异常，请刷新核对' : '')
    const task = readProblem(store.task, '任务状态', time)
      || (active !== null && !active?.route?.id ? '任务状态不完整，请刷新核对' : '')
    return { routes, bindings, task }
  }
  const problems = computed(() => readProblems(now.value))
  // Do not rebuild every route and waypoint on each clock tick.
  const bindingIssue = computed(() => problems.value.bindings)
  const taskIssue = computed(() => problems.value.task)
  const error = computed(() => problems.value.routes || problems.value.bindings)
  const tasks = computed(() => {
    if (!validRoutes.value) return []
    const bindings = routeBindingIndex(store.routeMaps.data)
    const localByRoute = new Map(localTasks.value.filter(task => task.gosRouteId).map(task => [task.gosRouteId, task]))
    const active = store.task.data
    return store.routes.data.map(route => {
      const record = bindings.get(route.id)
      const key = record?.mapKey
      const revision = catalog.value?.revisions?.[key]
      // Keep the prior assignment searchable during a catalog outage, but never executable.
      const knownAssignment = !bindingIssue.value && typeof key === 'string' && key.trim() && record.routeVersion === route.version
      const mapId = knownAssignment ? key : ''
      const bindingPending = !bindingIssue.value && !matchesRouteBinding(route, bindings, key, revision)
      const running = active?.route?.id === route.id ? active : null
      const knownStatus = running && Object.hasOwn(statusByCode, running.status) ? statusByCode[running.status] : ''
      const statusIssue = taskIssue.value || (running && !knownStatus ? '任务状态无法识别，请刷新核对' : '')
      const local = localByRoute.get(route.id)
      return {
        description: '', rounds: 1, dwell: null, failure: '', actions: [], ...local,
        id: route.id, robotId: 'm20', gosRoute: route, name: route.name, mapId,
        hasBinding: bindings.has(route.id), conflicts: configConflicts(route.points),
        bindingPending, mapRevision: revision,
        bindingReason: !record ? '缺少地图绑定' : !knownAssignment ? '绑定的路线版本已变化'
          : !revision ? '地图修订不可用' : !record.mapRevision ? '旧绑定缺少地图修订号' : '地图修订已变化',
        scene: bindingIssue.value ? '所属地图待核对' : !mapId ? '所属地图待同步'
          : bindingPending ? mapId + ' · 修订待核对' : mapId,
        points: route.points.map((point, index) => ({
          id: 'gos-point-' + index, sourceIndex: index, name: local?.points[index]?.name || 'P' + (index + 1),
          x: point.x, y: point.y, config: pointConfig(point),
        })),
        statusIssue, status: statusIssue ? 'unknown' : knownStatus || 'pending',
        completed: running?.completedPoints ?? 0,
        updated: local?.updated || Date.parse(route.updatedAt) || null,
      }
    })
  })
  let partiallySaved = null
  let editSession = 0

  async function repair(task, mapId) {
    if (!enabled.value || !task?.gosRoute || !catalog.value?.maps.includes(mapId)) throw new Error('请重新选择已保存路线和有效地图')
    const editor = createRouteEditor(store, catalog)
    editor.load(task.gosRoute)
    editor.state.mapKey = mapId
    const ok = await editor.bindMap()
    if (!ok && editor.state.error) throw new Error(editor.state.error)
    return ok
  }

  async function save(form, task, copy) {
    if (!enabled.value) throw new Error('请在实机巡检任务中保存')
    if (!form.baseMapRevision || form.baseMapRevision !== catalog.value?.revisions?.[form.mapId]) {
      throw new Error('地图修订缺失或已变化，请重新加载并核对路线点位')
    }
    const editor = createRouteEditor(store, catalog)
    const session = editSession
    const original = task?.gosRoute
    const reuse = partiallySaved && partiallySaved.taskId === task?.id && partiallySaved.copy === copy
    const alreadyWritten = reuse ? partiallySaved.route : null
    const payload = JSON.stringify(form)
    if (alreadyWritten && partiallySaved.payload === payload) {
      // bindMap re-reads both resources before deciding whether to write.
      // The previous failed PUT can leave routeMaps.stale until that read.
      editor.load(alreadyWritten)
      editor.state.mapKey = form.mapId
      if (!await editor.bindMap()) throw new Error(editor.state.error || '同步所属地图失败')
      if (session === editSession) partiallySaved = null
      return alreadyWritten
    }
    const { routes, bindings } = readProblems(Date.now())
    if (routes || bindings) throw new Error(routes || bindings)
    if (original && !alreadyWritten && original.version !== form.baseRouteVersion) throw new Error('路线已更新，请返回任务列表后重新打开编辑。')
    const source = alreadyWritten || original
    if (source) editor.load(source)
    else editor.create()
    if (copy && !alreadyWritten && original) editor.copyAsNew()
    const copyPoints = original && (!task.mapId || task.mapId === form.mapId)
    const mapNumber = copyPoints ? original.points[0]?.mapId ?? 0 : 0
    const draft = editor.state.draft
    draft.name = form.name
    if (original && task.mapId && task.mapId !== form.mapId) draft.returnToDock = null
    draft.points = form.points.map((point, index) => {
      const saved = routePoint(point, index, copyPoints ? original.points[point.sourceIndex] : null, mapNumber)
      const charge = form.returnToCharge && index === form.points.length - 1
      const existingCharge = saved.pointTask?.action === 'CHARGE' || saved.pointInfo === 3
      if (charge && !existingCharge) {
        if (!verified.charge) throw new Error('回充能力未验证，不能将回充转移到另一点位')
        if ((saved.pointTask?.action && saved.pointTask.action !== 'NONE') || saved.pointTask?.waitMs || saved.pointTask?.manualApproval)
          throw new Error('末点已有任务或等待设置，请先在高级编辑中核对，不能直接覆盖为回充')
      }
      if (existingCharge && !charge) {
        saved.pointInfo = 1
        saved.yaw = 1000
        saved.pointTask = { ...pointDefaults(index).pointTask, ...saved.pointTask, action: 'NONE' }
      }
      if (charge && !existingCharge) {
        saved.pointInfo = 1
        saved.pointTask = { ...pointDefaults(index).pointTask, ...saved.pointTask, action: 'CHARGE', waitMs: 0, manualApproval: false }
      }
      return saved
    })
    editor.state.mapKey = form.mapId

    const route = await editor.save()
    if (!route) {
      if (session === editSession && !editor.state.isNew && (editor.state.draft?.version !== source?.version || editor.state.draft?.id !== source?.id)) {
        partiallySaved = { taskId: task?.id, copy, payload, route: editor.state.draft }
      }
      const message = editor.state.error || store.configuration.error || store.configurationBlock() || '无法保存路线'
      throw new Error(message.replace('可重试「保存所属地图」', '可再次点击「保存巡检路线」重试同步'))
    }
    if (session === editSession) partiallySaved = null
    return route
  }

  async function remove(task) {
    if (!enabled.value) throw new Error('请在实机巡检任务中删除')
    const editor = createRouteEditor(store, catalog)
    editor.load(task.gosRoute)
    if (!await editor.deleteRoute()) throw new Error(store.configuration.error || '无法删除路线')
  }

  function reset() {
    editSession++
    partiallySaved = null
  }

  return { store, tasks, problems, readProblems, error, save, remove, repair, reset }
}
