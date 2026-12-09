import { computed, onBeforeUnmount, watch } from 'vue'
import { createConsoleStore } from '../../m20-console/store'
import { createRouteEditor } from '../../m20-console/routeEditor'
import { pointDefaults } from '../../m20-console/routeModel'
import { createPoller } from '../../m20-console/polling'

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

export function useRobotInspectionRoutes(enabled, catalog, localTasks) {
  const store = createConsoleStore({ mapControlsOnly: true })
  const editor = createRouteEditor(store, catalog)
  const poller = createPoller(store.refresh, 3000)
  watch(enabled, value => value ? poller.start() : poller.stop(), { immediate: true })
  onBeforeUnmount(() => { poller.stop(); store.stop() })

  const tasks = computed(() => {
    const bindings = new Map(store.routeMaps.data?.map(item => [item.routeId, item.mapKey]))
    const localByRoute = new Map(localTasks.value.filter(task => task.gosRouteId).map(task => [task.gosRouteId, task]))
    const active = store.task.stale ? null : store.task.data
    return (store.routes.data ?? []).map(route => {
      const mapId = bindings.get(route.id) ?? ''
      const running = active?.route?.id === route.id ? active : null
      const local = localByRoute.get(route.id)
      return {
        description: '', rounds: 1, dwell: null, failure: '', actions: [], ...local,
        id: route.id, robotId: 'm20', gosRoute: route, name: route.name, mapId,
        scene: mapId || '未设置巡检地图',
        points: route.points.map((point, index) => ({
          id: 'gos-point-' + index, sourceIndex: index, name: local?.points[index]?.name || 'P' + (index + 1),
          x: point.x, y: point.y, config: pointConfig(point),
        })),
        status: statusByCode[running?.status] || 'pending', completed: running?.completedPoints ?? 0,
        updated: local?.updated || Date.parse(route.updatedAt) || null,
      }
    })
  })
  const error = computed(() => store.routes.error || store.routeMaps.error)
  let partiallySaved = null
  let editSession = 0

  async function save(form, task, copy) {
    const session = editSession
    const original = task?.gosRoute
    const reuse = partiallySaved && partiallySaved.taskId === task?.id && partiallySaved.copy === copy
    const alreadyWritten = reuse ? partiallySaved.route : null
    const payload = JSON.stringify(form)
    if (store.routes.stale || store.routeMaps.stale) throw new Error(error.value || '正在读取服务器路线，请稍候')
    if (original && !alreadyWritten && original.version !== form.baseRouteVersion) throw new Error('路线已更新，请返回任务列表后重新打开编辑。')
    if (alreadyWritten && partiallySaved.payload === payload) {
      editor.load(alreadyWritten)
      editor.state.mapKey = form.mapId
      if (!await editor.bindMap()) throw new Error(editor.state.error || '同步所属地图失败')
      if (session === editSession) partiallySaved = null
      return alreadyWritten
    }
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
      if (saved.pointTask?.action === 'CHARGE' || saved.pointInfo === 3) {
        saved.pointInfo = 1
        saved.yaw = 1000
        saved.pointTask = { ...pointDefaults(index).pointTask, ...saved.pointTask, action: 'NONE' }
      }
      if (charge) {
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
    editor.load(task.gosRoute)
    if (!await editor.deleteRoute()) throw new Error(store.configuration.error || '无法删除路线')
  }

  function reset() {
    editSession++
    partiallySaved = null
  }

  return { store, tasks, error, save, remove, reset }
}
