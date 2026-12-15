<script setup>
import { configConflicts } from '../../shared/routeChecks.js'
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { ArrowLeft, Crosshair, Plus, Save, Shield, Trash2 } from 'lucide-vue-next'
import { mapContainsPoint } from '../map/generateScene.js'
import { readMapGrid, readMapPointCloud } from '../../m20-console/readMapAssets'
import { verified } from '../../m20-console/capabilities'
import { requestId } from '../../m20-console/api'
import RouteMapPicker from './RouteMapPicker.vue'

const props = defineProps({
  task: { type: Object, default: null },
  maps: { type: Array, required: true },
  appearance: { type: String, default: 'dark' },
  cloudStyle: { type: String, default: 'current' },
  catalogStatus: String,
  catalogError: String,
  activeMapId: String,
  real: Boolean,
  saving: Boolean,
  submissionError: String,
  uncertain: Boolean,
  copy: Boolean,
})
const emit = defineEmits(['save', 'cancel', 'edited'])

const task = props.task
const pointOptions = [
  { key: 'terrain', label: '地形', options: [['flat', '平地'], ['stairs', '楼梯']] },
  { key: 'navigation', label: '导航方式', options: [['autonomous', '自主导航'], ['straight', '直线导航']] },
  { key: 'gait', label: '步态', options: [['agile-flat', '敏捷平地'], ['agile-stairs', '敏捷楼梯']] },
  { key: 'speed', label: '速度档位', options: [['low', '低'], ['medium', '中'], ['high', '高']] },
  { key: 'posture', label: '行进姿态', options: [['forward', '前进'], ['reverse', '后退']] },
]
const routeName = ref(task ? task.name + (props.copy ? '（副本）' : '') : '')
const originalEnd = task?.gosRoute?.points?.at(-1)
const hadCharge = originalEnd?.pointTask?.action === 'CHARGE' || originalEnd?.pointInfo === 3
const returnToCharge = ref(hadCharge)
const mapId = ref(task ? task.mapId ?? '' : props.activeMapId ?? '')
const mapOption = computed(() => props.maps.find(map => map.id === mapId.value))
const robotRaster = shallowRef(null)
const robotCloud = shallowRef(null)
const rasterStatus = ref('loading')
const cloudStatus = ref('loading')
const selectedMap = computed(() => props.real ? robotRaster.value?.map : mapOption.value)
const points = ref((task?.points ?? []).map(point => ({
  id: point?.id || requestId(),
  sourceIndex: point?.sourceIndex,
  name: typeof point === 'string' ? point : point?.name ?? '',
  x: Number.isFinite(point?.x) ? point.x : null,
  y: Number.isFinite(point?.y) ? point.y : null,
  config: pointConfigFrom(point?.config),
})))
const versionChanged = computed(() => props.real && task?.gosRoute?.version !== props.task?.gosRoute?.version)
const originalLast = computed(() => hadCharge && points.value.at(-1)?.sourceIndex === task.gosRoute.points.length - 1)
const actionNames = { SCAN_SEEK: '搜查', MULTI_PERSON_SPIN: '多人旋转搜查', PERSON_APPROACH: '人员接近', BLINK_LIGHT: '闪灯' }
const specialActions = computed(() => points.value.flatMap((point,index) => {
  const action = task?.gosRoute?.points[point.sourceIndex]?.pointTask?.action
  const label = 'P' + (index + 1) + ' '
  if (returnToCharge.value && index === points.value.length - 1) return [label + '回充']
  return action && !['NONE', 'CHARGE'].includes(action) ? [label + (actionNames[action] || action)] : []
}))
const conflicts = computed(() => props.real ? configConflicts(points.value.map(point => ({
  navigationMode: point.config.navigation === 'autonomous' ? 1 : 0,
  mode: point.config.terrain === 'stairs' ? 'STAIR' : 'FLAT',
  gait: point.config.gait === 'agile-stairs' ? 0x3003 : 0x3002,
  speed: point.config.speed === 'low' ? 1 : 0,
  pointTask: task?.gosRoute?.points[point.sourceIndex]?.pointTask,
}))) : [])
const draftSnapshot = () => JSON.stringify([routeName.value, mapId.value, returnToCharge.value, points.value])
let savedSnapshot = draftSnapshot()
function markSaved() { savedSnapshot = draftSnapshot() }
function canLeave() {
  if (savedSnapshot === draftSnapshot()) return true
  return window.confirm('确认离开路线编辑并放弃未保存的修改？')
}
defineExpose({ markSaved, canLeave })
function protectDraft(event) {
  if (draftSnapshot() === savedSnapshot && !props.saving) return
  event.preventDefault()
  event.returnValue = ''
}
window.addEventListener('beforeunload', protectDraft)
onBeforeUnmount(() => window.removeEventListener('beforeunload', protectDraft))
const legacyPoints = mapId.value ? [] : points.value.map(point => task?.gosRoute ? point : { ...point, x: null, y: null })
const mapDrafts = new Map()
const pointId = ref(null)
const adjusting = ref(false)
const adjustmentError = ref('')
const selectedPointIds = ref(new Set())
const pointsScroll = ref(null)
const coordinates = reactive({ x: '', y: '' })
const nextPointConfig = reactive(pointConfigFrom())
const bulkRange = reactive({ start: '', end: '' })
const bulkStatus = ref(null)
const pointError = ref('')
const saveError = ref('')
watch(draftSnapshot, () => {
  saveError.value = ''
  emit('edited')
})
watch(originalLast, (current, previous) => {
  if (previous && !current) returnToCharge.value = false
})
const pointRows = computed(() => points.value.map((point, index) => ({
  point,
  label: pointLabel(index),
  routeIndex: index + 1,
  positioned: mapContainsPoint(selectedMap.value, point),
})))
const positionedPoints = computed(() => pointRows.value.filter(row => row.positioned).map(({ point, routeIndex }) => ({
  x: point.x, y: point.y, routeIndex, selected: adjusting.value && point.id === pointId.value,
})))
const repositioning = computed(() => pointRows.value.find(row => row.point.id === pointId.value))
const allPointsSelected = computed(() => points.value.length > 0 && selectedPointIds.value.size === points.value.length)
const somePointsSelected = computed(() => selectedPointIds.value.size > 0 && !allPointsSelected.value)
const adjustmentHint = computed(() => adjustmentError.value || (repositioning.value
  ? `已选 ${repositioning.value.label}，右键点击新位置。`
  : '右键点击点位标记，选中要调整的点位。'))

watch(() => positionedPoints.value.length, count => {
  if (!count && adjusting.value) stopAdjustment()
})
watch(() => props.activeMapId, id => {
  if (!task && !mapId.value && id) {
    const clean = savedSnapshot === draftSnapshot()
    selectMap(id)
    if (clean) markSaved()
  }
})
watch([() => props.real ? mapOption.value?.id : '', () => mapOption.value?.revision], ([id, revision], _, onCleanup) => {
  robotRaster.value = null
  robotCloud.value = null
  rasterStatus.value = cloudStatus.value = 'loading'
  if (!id) return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  readMapGrid(id, controller.signal).then(result => {
    if (controller.signal.aborted) return
    robotRaster.value = { ...result, map: { ...result.map, label: id, revision } }
    rasterStatus.value = 'ready'
  }).catch(() => { if (!controller.signal.aborted) rasterStatus.value = 'error' })
  readMapPointCloud(id, controller.signal).then(result => {
    if (controller.signal.aborted) return
    robotCloud.value = result.points
    cloudStatus.value = 'ready'
  }).catch(() => { if (!controller.signal.aborted) cloudStatus.value = 'error' })
}, { immediate: true })

function pointConfigFrom(saved) {
  const config = { obstacleAvoidance: saved?.obstacleAvoidance !== false }
  for (const { key, options } of pointOptions) {
    config[key] = options.find(([value]) => value === saved?.[key])?.[0] ?? options[0][0]
  }
  return config
}

function pointLabel(index) {
  return `P${index + 1}`
}

function savedPointName(name, label) {
  const value = typeof name === 'string' ? name.trim() : ''
  return value && !/^(?:P[1-9]\d*|点位\s+[1-9]\d*)$/u.test(value) ? name : label
}

function clearNewCoordinates() {
  coordinates.x = ''
  coordinates.y = ''
  pointError.value = ''
}

function selectMap(id) {
  if (id === mapId.value) return
  if (mapId.value) mapDrafts.set(mapId.value, points.value)
  mapId.value = id
  points.value = mapDrafts.get(id) ?? legacyPoints.map(point => ({ ...point, config: { ...point.config } }))
  stopAdjustment()
  selectedPointIds.value.clear()
  saveError.value = ''
  clearNewCoordinates()
  Object.assign(nextPointConfig, pointConfigFrom())
  bulkRange.start = ''
  bulkRange.end = ''
  bulkStatus.value = null
}

function addPoint(point) {
  if (!mapContainsPoint(selectedMap.value, point)) {
    pointError.value = '点位超出当前地图范围，请重新设定。'
    return
  }
  if (returnToCharge.value && !window.confirm('新增点位会改变末点并取消原回充动作。确认添加？')) return
  returnToCharge.value = false
  points.value.push({ id: requestId(), name: '', ...point, config: { ...nextPointConfig } })
  stopAdjustment()
  saveError.value = ''
  bulkStatus.value = null
  clearNewCoordinates()
  void nextTick(() => {
    const scroller = pointsScroll.value
    if (scroller) scroller.scrollTop = scroller.scrollHeight
  })
}

function mapLocation({ x, y }) {
  const location = { x, y }
  if (!mapContainsPoint(selectedMap.value, location)) return location
  const rounded = { x: Number(x.toFixed(3)), y: Number(y.toFixed(3)) }
  return mapContainsPoint(selectedMap.value, rounded) ? rounded : location
}

function pickPoint(point) {
  if (!adjusting.value) addPoint(mapLocation(point))
}

function rightPickPoint({ x, y, routeIndex, within }) {
  if (!adjusting.value) return
  if (!repositioning.value) {
    const row = pointRows.value[routeIndex - 1]
    if (!within || !row?.positioned) {
      adjustmentError.value = '请右键点击已有的点位标记。'
      return
    }
    pointId.value = row.point.id
    adjustmentError.value = ''
    return
  }
  if (!within || !mapContainsPoint(selectedMap.value, { x, y })) {
    adjustmentError.value = `新位置超出地图范围。请在图内右键移动 ${repositioning.value.label}。`
    return
  }
  Object.assign(repositioning.value.point, mapLocation({ x, y }))
  pointId.value = null
  adjustmentError.value = ''
  saveError.value = ''
}

function enterCoordinates() {
  const { x, y } = coordinates
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    pointError.value = '请输入有效的 X、Y 坐标。'
    return
  }
  addPoint({ x, y })
}

function stopAdjustment() {
  adjusting.value = false
  pointId.value = null
  adjustmentError.value = ''
}

function toggleAdjustment() {
  if (adjusting.value) stopAdjustment()
  else if (positionedPoints.value.length) adjusting.value = true
}

function applyBulkConfig() {
  if (!points.value.length) return
  const { start, end } = bulkRange
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || start > end || end > points.value.length) {
    bulkStatus.value = { error: true, text: `请输入 1 至 ${points.value.length} 的整数，且起始点位不得大于结束点位。` }
    return
  }
  for (const point of points.value.slice(start - 1, end)) point.config = { ...nextPointConfig }
  const range = start === end ? pointLabel(start - 1) : `${pointLabel(start - 1)} 至 ${pointLabel(end - 1)}`
  bulkStatus.value = { error: false, text: `已在草稿中应用配置到 ${range}。` }
}

function selectAllPoints(checked) {
  selectedPointIds.value = new Set(checked ? points.value.map(point => point.id) : [])
}

function removePoints(ids) {
  if (!ids.size || props.saving) return
  if (returnToCharge.value && ids.has(points.value.at(-1)?.id)) {
    if (!window.confirm('删除当前末点将取消回充，保留的点位动作保持不变。确认删除？')) return
    returnToCharge.value = false
  }
  points.value = points.value.filter(point => !ids.has(point.id))
  if (ids.has(pointId.value)) pointId.value = null
  adjustmentError.value = ''
  for (const id of ids) selectedPointIds.value.delete(id)
  bulkStatus.value = null
  saveError.value = ''
}

function removePoint(id) {
  removePoints(new Set([id]))
}

function saveRoute() {
  if (props.saving || props.uncertain || conflicts.value.length) return
  const name = routeName.value.trim()
  if (!name || !selectedMap.value) {
    saveError.value = '请填写路线名称并选择巡检地图。'
    return
  }
  if (!points.value.length || positionedPoints.value.length !== points.value.length) {
    saveError.value = '请至少添加一个点位，并为每个点位填写地图范围内的坐标。'
    return
  }
  if (props.real && returnToCharge.value && points.value.at(-1)?.config.terrain !== 'flat') {
    saveError.value = '请把回充末点设在平地，或取消末点自动回充。'
    return
  }
  emit('save', {
    name,
    baseRouteVersion: task?.gosRoute?.version,
    baseMapRevision: selectedMap.value.revision,
    mapId: selectedMap.value.id,
    scene: selectedMap.value.label,
    ...(props.real && { returnToCharge: returnToCharge.value }),
    points: pointRows.value.map(({ point, label }) => ({
      ...point, name: savedPointName(point.name, label), config: { ...point.config },
    })),
  })
}
</script>

<template>
  <section class="route-editor" aria-labelledby="route-editor-title">
    <header class="route-editor-header">
      <h2 id="route-editor-title">{{ task && !copy ? '编辑巡检路线' : '新建巡检路线' }}</h2>
      <button type="button" class="button route-return" :disabled="saving" @click="emit('cancel')">
        <ArrowLeft :size="15" aria-hidden="true" />返回任务列表
      </button>
    </header>

    <slot />
    <form class="route-editor-form" :inert="saving || undefined" :aria-busy="saving" novalidate @submit.prevent="saveRoute">
      <div class="panel route-editor-basics">
        <label class="route-field">
          <span>路线名称</span>
          <input :disabled="saving" v-model="routeName" type="text" required maxlength="80" placeholder="输入巡检路线名称" autocomplete="off">
        </label>
        <label class="route-field">
          <span>巡检地图</span>
          <select :value="mapId" :disabled="saving" required aria-label="巡检地图" @change="selectMap($event.target.value)">
            <option value="">选择巡检地图</option>
            <option v-if="mapId && !mapOption" :value="mapId" disabled>{{ task?.scene || mapId }}（暂不可用）</option>
            <option v-for="map in maps" :key="map.id" :value="map.id">{{ map.label }}</option>
          </select>
        </label>
        <p v-if="catalogStatus === 'loading' || catalogStatus === 'error'" class="route-catalog-note" role="status">
          {{ catalogError || (catalogStatus === 'loading' ? '正在读取地图目录…' : '地图目录读取失败。') }}
        </p>
      </div>

      <RouteMapPicker :map="selectedMap ?? mapOption" :waypoints="positionedPoints" :real="real"
        :robot-raster="robotRaster?.raster" :robot-cloud="robotCloud" :robot-raster-status="rasterStatus" :robot-cloud-status="cloudStatus"
        :appearance="appearance" :cloud-style="cloudStyle" :adjusting="adjusting" :adjustment-hint="adjustmentHint"
        @point-pick="pickPoint" @point-right-pick="rightPickPoint" />

      <div v-if="selectedMap" class="route-point-workspace">
        <section class="panel route-point-config" aria-labelledby="route-point-config-title">
          <h3 id="route-point-config-title">点位配置</h3>
          <p class="route-config-context">
            用于新增点位和批量应用。
            <span class="route-config-hint">{{ adjusting ? '在 2D 栅格图中右键调整点位。' : '点击 2D 栅格图或输入坐标添加点位。' }}</span>
          </p>
          <label v-for="field in pointOptions" :key="field.key" class="route-field">
            <span>{{ field.label }}</span>
            <select v-model="nextPointConfig[field.key]" :aria-label="field.label">
              <option v-for="[value, label] in field.options" :key="value" :value="value">{{ label }}</option>
            </select>
          </label>
          <button type="button" class="button route-obstacle-toggle" aria-label="避障"
            :aria-pressed="nextPointConfig.obstacleAvoidance" @click="nextPointConfig.obstacleAvoidance = !nextPointConfig.obstacleAvoidance">
            <Shield :size="15" aria-hidden="true" /><span>避障</span><strong>{{ nextPointConfig.obstacleAvoidance ? '开启' : '关闭' }}</strong>
          </button>
          <div class="route-coordinate-fields">
            <label class="route-field">
              <span>X（米）</span>
              <input v-model.number="coordinates.x" type="number" step="any" placeholder="X" aria-label="X 坐标（米）"
                @input="pointError = ''" @keydown.enter.prevent="enterCoordinates">
            </label>
            <label class="route-field">
              <span>Y（米）</span>
              <input v-model.number="coordinates.y" type="number" step="any" placeholder="Y" aria-label="Y 坐标（米）"
                @input="pointError = ''" @keydown.enter.prevent="enterCoordinates">
            </label>
            <div class="route-coordinate-actions">
              <button type="button" class="button route-primary" @click="enterCoordinates">
                <Plus :size="14" aria-hidden="true" />添加点位
              </button>
              <button type="button" class="button route-coordinate-adjust" :aria-pressed="adjusting"
                :disabled="!positionedPoints.length" @click="toggleAdjustment">
                <Crosshair :size="14" aria-hidden="true" />{{ adjusting ? '取消调整' : '调整坐标' }}
              </button>
            </div>
          </div>
          <p v-if="pointError" class="route-error" role="alert">{{ pointError }}</p>
          <section class="route-bulk" aria-labelledby="route-bulk-title">
            <h4 id="route-bulk-title">批量配置</h4>
            <div class="route-bulk-range">
              <label class="route-field">
                <span>起始点位</span>
                <input v-model.number="bulkRange.start" type="number" min="1" :max="points.length || undefined" step="1"
                  placeholder="1" @input="bulkStatus = null" @keydown.enter.prevent="applyBulkConfig">
              </label>
              <label class="route-field">
                <span>结束点位</span>
                <input v-model.number="bulkRange.end" type="number" min="1" :max="points.length || undefined" step="1"
                  :placeholder="String(points.length || 1)" @input="bulkStatus = null" @keydown.enter.prevent="applyBulkConfig">
              </label>
            </div>
            <div class="route-bulk-actions">
              <button type="button" class="button" :disabled="!points.length" @click="applyBulkConfig">批量应用</button>
              <p v-if="bulkStatus" class="route-bulk-status" :class="{ 'is-error': bulkStatus.error }"
                :role="bulkStatus.error ? 'alert' : 'status'">{{ bulkStatus.text }}</p>
            </div>
          </section>
        </section>
        <section class="panel route-editor-points" aria-labelledby="route-points-title">
          <div class="route-points-header">
            <h3 id="route-points-title">巡检点位</h3>
            <div class="route-points-header-actions">
              <span>{{ positionedPoints.length }} / {{ points.length }} 个已设坐标</span>
              <label v-if="real" class="route-charge-toggle">
                <input v-model="returnToCharge" type="checkbox" :disabled="saving || (!returnToCharge && (versionChanged || (!verified.charge && !originalLast)))" @change="saveError = ''">
                末点自动回充{{ versionChanged ? '（版本变化，请重新核对）' : !verified.charge ? (originalLast && !returnToCharge ? '（可恢复原值）' : '（后端未验证）') : '' }}
              </label>
              <button type="button" class="button route-bulk-remove" :disabled="!selectedPointIds.size"
                aria-label="删除所选" aria-describedby="route-selected-count" @click="removePoints(selectedPointIds)">
                <Trash2 :size="14" aria-hidden="true" />删除所选 <span id="route-selected-count">({{ selectedPointIds.size }})</span>
              </button>
              <button type="submit" class="button route-primary" :disabled="saving || uncertain || !!conflicts.length"><Save :size="15" aria-hidden="true" />{{ saving ? '正在保存…' : '保存巡检路线' }}</button>
            </div>
          </div>
          <p v-if="specialActions.length || (hadCharge && !originalLast)" class="route-config-context">
            {{ specialActions.join(' · ') }} {{ hadCharge && !originalLast ? '原回充末点已改变，请核对回充设置。' : '' }}
          </p>
          <p v-if="conflicts.length" class="route-error" role="alert">{{ conflicts.join('。') }}</p>
          <p v-if="saveError || submissionError"  class="route-error" role="alert">{{ saveError || submissionError }}</p>

          <div v-if="points.length" ref="pointsScroll" class="route-points-scroll" tabindex="0" aria-label="巡检点位列表" role="region">
            <div class="route-point-grid">
              <div class="route-point-columns">
                <span class="route-point-select-column">
                  <input class="route-point-checkbox" type="checkbox" aria-label="选择全部点位" title="选择全部点位"
                    :checked="allPointsSelected" :indeterminate.prop="somePointsSelected" @change="selectAllPoints($event.target.checked)">
                </span>
                <span aria-hidden="true">点位</span>
                <span v-for="field in pointOptions" :key="field.key" aria-hidden="true">{{ field.label }}</span>
                <span aria-hidden="true">避障</span>
                <span aria-hidden="true">X（米）</span>
                <span aria-hidden="true">Y（米）</span>
                <span aria-hidden="true">操作</span>
              </div>
              <ol class="route-point-list" aria-label="巡检顺序">
                <li v-for="{ point, label, positioned } in pointRows" :key="point.id" data-waypoint :aria-label="label"
                  :class="{ 'is-selected': point.id === pointId, 'is-invalid': !positioned }">
                  <span class="route-point-select-column">
                    <input v-model="selectedPointIds" class="route-point-checkbox" type="checkbox" :value="point.id"
                      :aria-label="`选择 ${label}`">
                  </span>
                  <span class="route-point-index">{{ label }}</span>
                  <div class="route-point-settings">
                    <label v-for="field in pointOptions" :key="field.key" class="route-field">
                      <select v-model="point.config[field.key]" :aria-label="`${label} ${field.label}`">
                        <option v-for="[value, text] in field.options" :key="value" :value="value">{{ text }}</option>
                      </select>
                    </label>
                  </div>
                  <button type="button" class="button route-point-obstacle" :aria-label="`${label} 避障`"
                    :title="point.config.obstacleAvoidance ? '避障开启' : '避障关闭'" :aria-pressed="point.config.obstacleAvoidance"
                    @click="point.config.obstacleAvoidance = !point.config.obstacleAvoidance">
                    <Shield :size="14" aria-hidden="true" /><span>{{ point.config.obstacleAvoidance ? '避障开' : '避障关' }}</span>
                  </button>
                  <div class="route-point-location">
                    <label class="route-field">
                      <input :disabled="saving" v-model.number="point.x" type="number" step="any" title="X 坐标（米）"
                        :aria-label="`${label} X 坐标`" :aria-invalid="!positioned"
                        @input="saveError = ''" @keydown.enter.prevent>
                    </label>
                    <label class="route-field">
                      <input :disabled="saving" v-model.number="point.y" type="number" step="any" title="Y 坐标（米）"
                        :aria-label="`${label} Y 坐标`" :aria-invalid="!positioned"
                        @input="saveError = ''" @keydown.enter.prevent>
                    </label>
                  </div>
                  <div class="route-point-actions">
                    <button type="button" class="button route-point-remove" :aria-label="`删除 ${label}`" title="删除点位" @click="removePoint(point.id)">
                      <Trash2 :size="15" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              </ol>
            </div>
          </div>
        </section>
      </div>

    </form>
  </section>
</template>

<style src="./inspection-route-editor.css" scoped></style>
