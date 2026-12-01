<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ChevronDown, Plus, X } from 'lucide-vue-next'
import InspectionRouteEditor from './InspectionRouteEditor.vue'

const props = defineProps({
  robots: { type: Array, required: true },
  maps: { type: Array, required: true },
  appearance: { type: String, default: 'dark' },
  cloudStyle: { type: String, default: 'current' },
  catalogStatus: { type: String, default: 'loading' },
  routeId: { type: String, default: '' },
  active: Boolean,
  emergency: Boolean,
})
const emit = defineEmits(['open-route', 'close-route'])

const storageKey = 'm20-inspection-tasks-v1'
const statuses = [
  ['all', '全部任务'], ['pending', '待执行'], ['running', '执行中'],
  ['paused', '已暂停'], ['completed', '已完成'], ['terminated', '已终止'],
]
const statusLabels = Object.fromEntries(statuses)
const columns = ['任务', '机器狗 / 场景', '巡检配置', '状态', '更新时间', '操作']
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

const tasks = ref(loadTasks())
const search = ref('')
const statusFilter = ref('all')
const robotFilter = ref('')
const dialog = ref(null)
const dialogMode = ref('')
const selectedId = ref('')
const storageError = ref('')
let timer = 0

const robotNames = computed(() => Object.fromEntries(props.robots.map(robot => [robot.id, robot.name])))
const selectedTask = computed(() => tasks.value.find(task => task.id === selectedId.value))
const editorTask = computed(() => tasks.value.find(task => task.id === props.routeId) ?? null)
const canEditRoute = computed(() => props.routeId === 'new' || Boolean(editorTask.value && !isInProgress(editorTask.value)))
const runningTask = computed(() => tasks.value.find(task => task.status === 'running'))
const counts = computed(() => {
  const result = { all: tasks.value.length }
  for (const task of tasks.value) result[task.status] = (result[task.status] || 0) + 1
  return result
})
const filtered = computed(() => {
  const keyword = search.value.trim().toLowerCase()
  return tasks.value.filter(task =>
    (statusFilter.value === 'all' || task.status === statusFilter.value) &&
    (!robotFilter.value || task.robotId === robotFilter.value) &&
    (!keyword || [task.name, task.scene, task.description, ...task.points.map(pointName)]
      .some(value => typeof value === 'string' && value.toLowerCase().includes(keyword))),
  )
})
const hasFilters = computed(() => Boolean(search.value || robotFilter.value || statusFilter.value !== 'all'))
const dialogTitle = computed(() => ({
  delete: '删除任务', run: '模拟执行',
})[dialogMode.value])
const runBlock = computed(() => {
  if (props.emergency) return '请先解除模拟急停。'
  if (runningTask.value && runningTask.value.id !== selectedId.value) return '已有其他任务执行中。'
  return ''
})

function loadTasks() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null')
    if (Array.isArray(saved)) {
      return saved.map(task => task.status === 'running' ? { ...task, status: 'paused' } : task)
    }
  } catch { /* 首次访问或缓存不可读时使用演示任务。 */ }
  return [{
    id: 'power-room-demo', name: '配电房例行巡检（演示）', description: '演示配电房选点和采集动作配置。',
    robotId: 'indoor', scene: '配电房演示场景', points: ['进线柜', '配电柜'], actions: ['拍照', '热成像'],
    rounds: 1, dwell: 8, failure: '停止任务', status: 'pending', completed: 0, updated: Date.now(),
  }]
}

function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(tasks.value))
    storageError.value = ''
  } catch {
    storageError.value = '浏览器无法保存任务。刷新页面后，本次改动可能丢失。'
  }
}

function clearFilters() {
  search.value = ''
  statusFilter.value = 'all'
  robotFilter.value = ''
}

function isInProgress(task) {
  return task.status === 'running' || task.status === 'paused'
}

function totalPoints(task) {
  return task.points.length * task.rounds
}

function pointName(point) {
  return typeof point === 'string' ? point : point?.name
}

async function openDialog(mode, task) {
  selectedId.value = task.id
  dialogMode.value = mode
  await nextTick()
  if (props.active && dialog.value && !dialog.value.open) dialog.value.showModal()
}

function saveTask(route) {
  if (!props.active || !canEditRoute.value) return
  const existing = editorTask.value
  const metadata = existing ?? {
    robotId: props.robots[0]?.id ?? '', description: '', rounds: 1, dwell: 8, failure: '停止任务', actions: [],
  }
  const task = {
    ...metadata, ...route, id: existing?.id || crypto.randomUUID(),
    status: 'pending', completed: 0, updated: Date.now(),
  }
  if (existing) tasks.value = tasks.value.map(item => item.id === task.id ? task : item)
  else tasks.value = [task, ...tasks.value]
  clearFilters()
  persist()
  emit('close-route')
}

function copyTask(task) {
  tasks.value = [{
    ...task, id: crypto.randomUUID(), name: `${task.name.slice(0, 75)}（副本）`,
    points: task.points.map(point => typeof point === 'string' ? point : {
      ...point,
      ...(point.config && { config: { ...point.config } }),
    }),
    actions: [...task.actions], status: 'pending', completed: 0, updated: Date.now(),
  }, ...tasks.value]
  clearFilters()
  persist()
}

function removeTask() {
  if (!selectedTask.value || isInProgress(selectedTask.value)) return
  tasks.value = tasks.value.filter(task => task.id !== selectedId.value)
  persist()
  dialog.value.close()
}

function updateRun(task, status) {
  task.status = status
  task.updated = Date.now()
  persist()
}

function schedulePoint(task) {
  timer = window.setTimeout(() => {
    task.completed += 1
    if (task.completed >= totalPoints(task)) updateRun(task, 'completed')
    else {
      updateRun(task, 'running')
      schedulePoint(task)
    }
  }, task.dwell * 1000)
}

function startRun(task) {
  if (runBlock.value || task.status === 'running') return
  if (task.status !== 'paused') task.completed = 0
  updateRun(task, 'running')
  schedulePoint(task)
}

function stopRun(task, status) {
  if (task.status === 'running') window.clearTimeout(timer)
  updateRun(task, status)
}

watch(() => props.emergency, value => {
  if (value && runningTask.value) stopRun(runningTask.value, 'paused')
})
watch(() => props.active, value => {
  if (!value && dialog.value?.open) dialog.value.close()
})
onBeforeUnmount(() => window.clearTimeout(timer))
</script>

<template>
  <section class="inspection-tasks" :aria-labelledby="routeId ? undefined : 'inspection-tasks-title'">
    <InspectionRouteEditor v-if="active && routeId && canEditRoute" :key="routeId" :task="editorTask" :maps="maps"
      :appearance="appearance" :cloud-style="cloudStyle" :catalog-status="catalogStatus"
      @save="saveTask" @cancel="emit('close-route')" />
    <section v-else-if="routeId" class="task-list" aria-labelledby="unavailable-route-title">
      <header class="task-list-header"><h3 id="unavailable-route-title">巡检路线</h3></header>
      <div class="task-empty">
        <p>{{ editorTask ? '请结束当前任务后再编辑路线。' : '未找到要编辑的巡检任务。' }}</p>
        <button type="button" class="task-button" @click="emit('close-route')">返回任务列表</button>
      </div>
    </section>
    <template v-else>
    <header class="tasks-intro">
      <div>
        <p class="tasks-kicker" lang="en">Inspection Missions</p>
        <h2 id="inspection-tasks-title">巡检任务</h2>
        <p class="tasks-intro-description">编排机器狗巡检点、采集动作与循环策略，并查看任务执行状态。</p>
      </div>
      <button type="button" class="task-button task-primary task-create" @click="emit('open-route', 'new')">
        <Plus :size="17" aria-hidden="true" />新建任务
      </button>
    </header>

    <div class="task-summary" role="group" aria-label="按任务状态查看">
      <button v-for="[status, label] in statuses" :key="status" type="button" class="task-stat"
        :aria-pressed="statusFilter === status" @click="statusFilter = status">
        <span>{{ label }}</span><strong>{{ counts[status] || 0 }}</strong>
      </button>
    </div>

    <div class="task-filters" role="search" aria-label="任务筛选">
      <label class="task-field task-search">
        <span>搜索任务</span>
        <input v-model="search" type="search" placeholder="任务名称、巡检点或场景">
      </label>
      <label class="task-field">
        <span>执行状态</span>
        <span class="task-select">
          <select v-model="statusFilter">
            <option v-for="[status, label] in statuses" :key="status" :value="status">
              {{ status === 'all' ? '全部状态' : label }}
            </option>
          </select>
          <ChevronDown :size="15" aria-hidden="true" />
        </span>
      </label>
      <label class="task-field">
        <span>机器狗</span>
        <span class="task-select">
          <select v-model="robotFilter">
            <option value="">全部机器狗</option>
            <option v-for="robot in robots" :key="robot.id" :value="robot.id">{{ robot.name }}</option>
          </select>
          <ChevronDown :size="15" aria-hidden="true" />
        </span>
      </label>
      <button type="button" class="task-button task-clear" :disabled="!hasFilters" @click="clearFilters">清除筛选</button>
    </div>

    <p v-if="storageError" class="task-error" role="alert">{{ storageError }}</p>

    <section class="task-list" aria-labelledby="task-list-title">
      <header class="task-list-header">
        <h3 id="task-list-title">任务列表</h3>
        <p aria-live="polite">显示 {{ filtered.length }} / {{ tasks.length }} 项</p>
      </header>

      <table v-if="filtered.length" aria-labelledby="task-list-title">
        <thead>
          <tr><th v-for="column in columns" :key="column" scope="col">{{ column }}</th></tr>
        </thead>
        <tbody>
          <tr v-for="task in filtered" :key="task.id">
            <td class="task-info">
              <strong>{{ task.name }}</strong>
              <p v-if="task.description">{{ task.description }}</p>
              <div v-if="task.actions.length" class="task-actions-tags">
                <span v-for="action in task.actions" :key="action">{{ action }}</span>
              </div>
            </td>
            <td class="task-context" data-label="机器狗 / 场景">
              <span>{{ robotNames[task.robotId] || '未分配机器狗' }}</span>
              <p>{{ task.scene }}</p>
            </td>
            <td class="task-context" data-label="巡检配置">
              <span>{{ task.points.length }} 个巡检点 · {{ task.rounds }} 轮</span>
              <p>默认停留 {{ task.dwell }} 秒</p>
              <p>异常：{{ task.failure }}</p>
            </td>
            <td data-label="状态">
              <span class="task-status" :data-status="task.status">{{ statusLabels[task.status] }}</span>
              <p v-if="isInProgress(task)" class="task-progress">{{ task.completed }} / {{ totalPoints(task) }} 点</p>
            </td>
            <td class="task-time" data-label="更新时间">
              <time :datetime="new Date(task.updated).toISOString()">{{ dateFormat.format(task.updated) }}</time>
            </td>
            <td class="task-operation-cell">
              <div class="task-operations">
                <button type="button" class="task-button task-primary" @click="openDialog('run', task)">
                  {{ isInProgress(task) ? '进度' : '执行' }}
                </button>
                <button type="button" class="task-button" :disabled="isInProgress(task)" @click="emit('open-route', task.id)">编辑</button>
                <button type="button" class="task-button" @click="copyTask(task)">复制</button>
                <button type="button" class="task-button task-danger" :disabled="isInProgress(task)" @click="openDialog('delete', task)">删除</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-else class="task-empty">
        <p>{{ tasks.length ? '没有符合条件的任务。' : '暂无巡检任务。' }}</p>
        <button type="button" class="task-button" @click="tasks.length ? clearFilters() : emit('open-route', 'new')">
          {{ tasks.length ? '清除筛选' : '新建任务' }}
        </button>
      </div>
    </section>

    <dialog ref="dialog" class="task-dialog" aria-labelledby="task-dialog-title">
      <div class="task-dialog-heading">
        <h3 id="task-dialog-title">{{ dialogTitle }}</h3>
        <button type="button" class="task-button task-close" aria-label="关闭" @click="dialog.close()"><X :size="18" /></button>
      </div>

      <template v-if="dialogMode === 'delete' && selectedTask">
        <p class="task-dialog-text">确定删除「{{ selectedTask.name }}」？</p>
        <div class="task-dialog-actions">
          <button type="button" class="task-button" @click="dialog.close()">取消</button>
          <button type="button" class="task-button task-danger" @click="removeTask">确认删除</button>
        </div>
      </template>

      <template v-else-if="dialogMode === 'run' && selectedTask">
        <p class="task-run-name">{{ selectedTask.name }}</p>
        <p class="task-dialog-text">此演示在浏览器内模拟巡检点进度。</p>
        <label class="task-run-progress">
          <span>{{ statusLabels[selectedTask.status] }} · {{ selectedTask.completed }} / {{ totalPoints(selectedTask) }} 点</span>
          <progress :value="selectedTask.completed" :max="totalPoints(selectedTask)"></progress>
        </label>
        <p v-if="runBlock" class="task-error" role="status">{{ runBlock }}</p>
        <div class="task-dialog-actions">
          <button v-if="isInProgress(selectedTask)" type="button" class="task-button task-danger" @click="stopRun(selectedTask, 'terminated')">终止任务</button>
          <button v-if="selectedTask.status === 'running'" type="button" class="task-button task-primary" @click="stopRun(selectedTask, 'paused')">暂停任务</button>
          <button v-else type="button" class="task-button task-primary" :disabled="Boolean(runBlock)" @click="startRun(selectedTask)">
            {{ selectedTask.status === 'paused' ? '继续模拟' : '开始模拟' }}
          </button>
        </div>
      </template>
    </dialog>
    </template>
  </section>
</template>

<style src="./inspection-tasks.css" scoped></style>
