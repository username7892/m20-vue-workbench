<script setup>
import { computed, nextTick, reactive, ref } from 'vue'
import { ArrowLeft, Plus, Save, Shield, Trash2, X } from 'lucide-vue-next'
import { worldToMap } from '../map/generateScene.js'
import RouteMapPicker from './RouteMapPicker.vue'

const props = defineProps({
  task: { type: Object, default: null },
  maps: { type: Array, required: true },
  appearance: { type: String, default: 'dark' },
  cloudStyle: { type: String, default: 'current' },
  catalogStatus: String,
})
const emit = defineEmits(['save', 'cancel'])

const task = props.task
const pointOptions = [
  { key: 'terrain', label: '地形', options: [['flat', '平地'], ['stairs', '楼梯']] },
  { key: 'navigation', label: '导航方式', options: [['autonomous', '自主导航'], ['straight', '直线导航']] },
  { key: 'gait', label: '步态', options: [['agile-flat', '敏捷平地'], ['agile-stairs', '敏捷楼梯']] },
  { key: 'speed', label: '速度档位', options: [['low', '低'], ['medium', '中'], ['high', '高']] },
  { key: 'posture', label: '行进姿态', options: [['forward', '前进'], ['reverse', '后退']] },
]
const routeName = ref(task?.name ?? '')
const mapId = ref(task?.mapId ?? '')
const selectedMap = computed(() => props.maps.find(map => map.id === mapId.value))
const points = ref((task?.points ?? []).map((point, index) => ({
  id: typeof point === 'object' && point?.id ? point.id : crypto.randomUUID(),
  name: typeof point === 'string' ? point : point?.name || `点位 ${index + 1}`,
  x: Number.isFinite(point?.x) ? point.x : null,
  y: Number.isFinite(point?.y) ? point.y : null,
  config: pointConfigFrom(point?.config),
})))
const legacyPoints = mapId.value ? [] : points.value.map(point => ({ ...point, x: null, y: null }))
const mapDrafts = new Map()
const pointId = ref('')
const pointsScroll = ref(null)
const xInput = ref(null)
const coordinates = reactive({ x: '', y: '' })
const nextPointConfig = reactive(pointConfigFrom())
const pointError = ref('')
const saveError = ref('')
const positionedPoints = computed(() => points.value.filter(point => containsPoint(selectedMap.value, point)))
const editingPoint = computed(() => points.value.find(point => point.id === pointId.value))
const activePointConfig = computed(() => editingPoint.value?.config ?? nextPointConfig)
const coordinateFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3, useGrouping: false })

function pointConfigFrom(saved) {
  const config = { obstacleAvoidance: saved?.obstacleAvoidance !== false }
  for (const { key, options } of pointOptions) {
    config[key] = options.find(([value]) => value === saved?.[key])?.[0] ?? options[0][0]
  }
  return config
}

function describePointConfig(config) {
  return pointOptions.map(({ key, options }) => options.find(([value]) => value === config[key])[1]).join(' · ')
}

function containsPoint(map, point) {
  if (!map || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false
  const { x, y } = worldToMap(map, point.x, point.y)
  const tolerance = 1e-7
  return x >= -tolerance && y >= -tolerance && x <= map.width + tolerance && y <= map.height + tolerance
}

function resetCoordinateEditor() {
  pointId.value = ''
  coordinates.x = ''
  coordinates.y = ''
  pointError.value = ''
}

function selectMap(id) {
  if (id === mapId.value) return
  if (mapId.value) mapDrafts.set(mapId.value, points.value)
  mapId.value = id
  points.value = mapDrafts.get(id) ?? legacyPoints.map(point => ({ ...point, config: { ...point.config } }))
  saveError.value = ''
  resetCoordinateEditor()
  Object.assign(nextPointConfig, pointConfigFrom())
}

function setPoint(point) {
  if (!containsPoint(selectedMap.value, point)) {
    pointError.value = '点位超出当前地图范围，请重新设定。'
    return
  }
  if (editingPoint.value) {
    editingPoint.value.x = point.x
    editingPoint.value.y = point.y
  } else {
    let number = points.value.length + 1
    const names = new Set(points.value.map(item => item.name))
    while (names.has(`点位 ${number}`)) number++
    points.value.push({ id: crypto.randomUUID(), name: `点位 ${number}`, ...point, config: { ...nextPointConfig } })
    Object.assign(nextPointConfig, pointConfigFrom())
    void nextTick(() => {
      const scroller = pointsScroll.value
      if (scroller) scroller.scrollTop = scroller.scrollHeight
    })
  }
  saveError.value = ''
  resetCoordinateEditor()
}

function pickPoint({ x, y }) {
  const rounded = { x: Number(x.toFixed(3)), y: Number(y.toFixed(3)) }
  setPoint(containsPoint(selectedMap.value, rounded) ? rounded : { x, y })
}

function enterCoordinates() {
  const x = Number(coordinates.x)
  const y = Number(coordinates.y)
  if (coordinates.x === '' || coordinates.y === '' || !Number.isFinite(x) || !Number.isFinite(y)) {
    pointError.value = '请输入有效的 X、Y 坐标。'
    return
  }
  setPoint({ x, y })
}

function editCoordinates(point, focus = false) {
  pointId.value = point.id
  coordinates.x = point.x ?? ''
  coordinates.y = point.y ?? ''
  pointError.value = ''
  if (focus) void nextTick(() => xInput.value?.focus())
}

function removePoint(id) {
  points.value = points.value.filter(point => point.id !== id)
  if (pointId.value === id) resetCoordinateEditor()
  saveError.value = ''
}

function saveRoute() {
  const name = routeName.value.trim()
  if (!name || !selectedMap.value) {
    saveError.value = '请填写路线名称并选择巡检地图。'
    return
  }
  if (!points.value.length || positionedPoints.value.length !== points.value.length || points.value.some(point => !point.name.trim())) {
    saveError.value = '请至少添加一个点位，并为每个点位填写名称和地图范围内的坐标。'
    return
  }
  emit('save', {
    name,
    mapId: selectedMap.value.id,
    scene: selectedMap.value.label,
    points: points.value.map(point => ({ ...point, name: point.name.trim(), config: { ...point.config } })),
  })
}
</script>

<template>
  <section class="route-editor" aria-labelledby="route-editor-title">
    <header class="route-editor-header">
      <h2 id="route-editor-title">{{ task ? '编辑巡检路线' : '新建巡检路线' }}</h2>
      <button type="button" class="button route-return" @click="emit('cancel')">
        <ArrowLeft :size="15" aria-hidden="true" />返回任务列表
      </button>
    </header>

    <form class="route-editor-form" novalidate @submit.prevent="saveRoute">
      <div class="panel route-editor-basics">
        <label class="route-field">
          <span>路线名称</span>
          <input v-model="routeName" type="text" required maxlength="80" placeholder="输入巡检路线名称" autocomplete="off">
        </label>
        <label class="route-field">
          <span>巡检地图</span>
          <select :value="mapId" required @change="selectMap($event.target.value)">
            <option value="">选择巡检地图</option>
            <option v-if="mapId && !selectedMap" :value="mapId" disabled>{{ task?.scene || mapId }}（暂不可用）</option>
            <option v-for="map in maps" :key="map.id" :value="map.id">{{ map.label }}</option>
          </select>
        </label>
        <p v-if="catalogStatus === 'loading' || catalogStatus === 'error'" class="route-catalog-note" role="status">
          {{ catalogStatus === 'loading' ? '正在读取本地地图目录…' : '本地地图目录读取失败。' }}
        </p>
      </div>

      <RouteMapPicker :map="selectedMap" :waypoints="positionedPoints"
        :appearance="appearance" :cloud-style="cloudStyle" @point-pick="pickPoint" />

      <div v-if="selectedMap" class="route-point-workspace">
        <section class="panel route-point-config" aria-labelledby="route-point-config-title">
          <h3 id="route-point-config-title">点位配置</h3>
          <p class="route-config-context">
            {{ editingPoint ? editingPoint.name || '当前点位' : '下一个新增点位' }}
            <span v-if="!editingPoint" class="route-config-hint">点击 2D 栅格图或输入坐标来添加点位。巡检顺序按添加排列。</span>
          </p>
          <label v-for="field in pointOptions" :key="field.key" class="route-field">
            <span>{{ field.label }}</span>
            <select v-model="activePointConfig[field.key]">
              <option v-for="[value, label] in field.options" :key="value" :value="value">{{ label }}</option>
            </select>
          </label>
          <div class="route-coordinate-fields">
            <label class="route-field">
              <span>X 坐标（米）</span>
              <input ref="xInput" v-model="coordinates.x" type="number" step="any" placeholder="X" @keydown.enter.prevent="enterCoordinates">
            </label>
            <label class="route-field">
              <span>Y 坐标（米）</span>
              <input v-model="coordinates.y" type="number" step="any" placeholder="Y" @keydown.enter.prevent="enterCoordinates">
            </label>
            <div class="route-coordinate-actions">
              <button type="button" class="button route-primary" @click="enterCoordinates">
                <Plus v-if="!editingPoint" :size="14" aria-hidden="true" />{{ editingPoint ? '更新点位' : '添加点位' }}
              </button>
              <button v-if="editingPoint" type="button" class="button route-coordinate-cancel" aria-label="结束编辑" title="结束编辑" @click="resetCoordinateEditor">
                <X :size="14" aria-hidden="true" />
              </button>
            </div>
          </div>
          <p v-if="pointError" class="route-error" role="alert">{{ pointError }}</p>
          <button type="button" class="button route-obstacle-toggle" aria-label="避障"
            :aria-pressed="activePointConfig.obstacleAvoidance" @click="activePointConfig.obstacleAvoidance = !activePointConfig.obstacleAvoidance">
            <Shield :size="15" aria-hidden="true" /><span>避障</span><strong>{{ activePointConfig.obstacleAvoidance ? '开启' : '关闭' }}</strong>
          </button>
        </section>
        <section class="panel route-editor-points" aria-labelledby="route-points-title">
          <div class="route-points-header">
            <h3 id="route-points-title">巡检点位</h3>
            <div class="route-points-header-actions">
              <span>{{ positionedPoints.length }} / {{ points.length }} 个已设坐标</span>
              <button type="submit" class="button route-primary"><Save :size="15" aria-hidden="true" />保存巡检路线</button>
            </div>
          </div>
          <p v-if="saveError" class="route-error" role="alert">{{ saveError }}</p>

          <div v-if="points.length" ref="pointsScroll" class="route-points-scroll" tabindex="0" aria-label="巡检点位列表" role="region">
            <ol class="route-point-list" aria-label="巡检顺序">
              <li v-for="(point, index) in points" :key="point.id" data-waypoint :class="{ 'is-selected': point.id === pointId }">
                <span class="route-point-index" :aria-label="`第 ${index + 1} 个点位`">{{ index + 1 }}</span>
                <div class="route-point-details">
                  <input v-model="point.name" class="route-point-name" type="text" maxlength="80" :aria-label="`点位 ${index + 1} 名称`">
                  <span class="route-point-settings">{{ describePointConfig(point.config) }}</span>
                  <span v-if="!point.config.obstacleAvoidance" class="route-obstacle-off">避障已关闭</span>
                </div>
                <output v-if="containsPoint(selectedMap, point)" class="route-point-location">
                  X {{ coordinateFormat.format(point.x) }} · Y {{ coordinateFormat.format(point.y) }} m
                </output>
                <span v-else class="route-point-location">待设坐标</span>
                <div class="route-point-actions">
                  <button type="button" class="button" :aria-pressed="point.id === pointId" @click="editCoordinates(point)">配置</button>
                  <button type="button" class="button" @click="editCoordinates(point, true)">{{ containsPoint(selectedMap, point) ? '修改坐标' : '设定坐标' }}</button>
                  <button type="button" class="button route-point-remove" :aria-label="`删除点位 ${index + 1}`" title="删除点位" @click="removePoint(point.id)"><Trash2 :size="15" aria-hidden="true" /></button>
                </div>
              </li>
            </ol>
          </div>
        </section>
      </div>

    </form>
  </section>
</template>

<style src="./inspection-route-editor.css" scoped></style>
