import { ref } from 'vue'

const storageKey = 'm20-inspection-tasks-v1'

// The same cache also holds supplemental data for real GOS routes.
export function isSimulationTask(task) {
  return !task.gosRouteId
}

function loadTasks() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null')
    if (Array.isArray(saved)) {
      return saved.map(task => isSimulationTask(task) && task.status === 'running' ? { ...task, status: 'paused' } : task)
    }
  } catch { /* 首次访问或缓存不可读时使用演示任务。 */ }
  return [{
    id: 'power-room-demo', name: '配电房例行巡检（演示）', description: '演示配电房选点和采集动作配置。',
    robotId: 'indoor', scene: '配电房演示场景', points: ['进线柜', '配电柜'], actions: ['拍照', '热成像'],
    rounds: 1, dwell: 8, failure: '停止任务', status: 'pending', completed: 0, updated: Date.now(),
  }]
}

export function useInspectionTasks() {
  const tasks = ref(loadTasks())
  const storageError = ref('')

  function persist(source) {
    try {
      let rows = tasks.value
      if (source === 'simulation') {
        // A point timer may outlive edits to a real route in another tab.
        // Keep the latest linked records, including additions and deletions.
        const stored = JSON.parse(localStorage.getItem(storageKey) || '[]')
        rows = [...rows.filter(isSimulationTask), ...stored.filter(task => !isSimulationTask(task))]
      }
      localStorage.setItem(storageKey, JSON.stringify(rows))
      storageError.value = ''
    } catch {
      storageError.value = '浏览器无法保存任务。刷新页面后，本次改动可能丢失。'
    }
  }

  return { tasks, storageError, persist }
}
