<script setup>
import { routeFeatureBlock } from '../m20-console/patrolReadiness'
import { verified } from '../m20-console/capabilities'
import PendingLaunchReview from '../m20-console/PendingLaunchReview.vue'
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'

const props = defineProps({
  maps: { type: Array, default: () => [] },
  mapId: { type: String, default: '' },
  routes: { type: Array, default: () => [] },
  routeId: { type: String, default: '' },
  connected: Boolean,
  liveMode: Boolean,
  picking: Boolean,
  candidate: { type: Object, default: null },
  localized: Boolean,
  running: Boolean,
  mapping: Boolean,
  navigationDisabled: Boolean,
  archivePreview: Boolean,
  poseMapReady: Boolean,
  keyboardEnabled: Boolean,
  emergency: Boolean,
  relocationStatus: Object,
  relocationBlock: String,
  routeStatus: String,
  reviewRoute: Object,
  patrol: Object,
  patrolPreflight: Object,
  mappingControls: Object,
})

const emit = defineEmits([
  'map-change', 'route-change', 'configure-routes', 'review-route', 'pick-pose', 'confirm-pose', 'start-route', 'stop-route',
  'start-map', 'save-map', 'move', 'release', 'live-destination', 'live-tab', 'review-operation', 'patrol-control',
  'apply-saved-map', 'release-map-operation', 'refresh-map-status',
  'patrol-action', 'refresh-patrol',
])

const deckId = useId()
const tabList = ref(null)
const tab = ref('navigation')
const mapName = ref('')
const linearSpeed = ref(0.3)
const hold = ref(null)

const tabs = [
  { id: 'navigation', label: '导航', icon: '⌖' },
  { id: 'mapping', label: '建图', icon: '▦' },
  { id: 'manual', label: '遥控', icon: '✥' },
]

const directions = [
  { id: 'forward', label: '前进', sign: '↑', linear: 1, angular: 0 },
  { id: 'left', label: '左转', sign: '↶', linear: 0, angular: 1 },
  { id: 'reverse', label: '后退', sign: '↓', linear: -1, angular: 0 },
  { id: 'right', label: '右转', sign: '↷', linear: 0, angular: -1 },
]
const arrowDirections = { ArrowUp: 'forward', ArrowDown: 'reverse', ArrowLeft: 'left', ArrowRight: 'right' }
const wasdDirections = { w: 'forward', s: 'reverse', a: 'left', d: 'right' }
const editableSelector = 'input, select, textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="spinbutton"], [role="slider"], [role="searchbox"], [role="listbox"], [role="dialog"], dialog[open]'

const workLocked = computed(() => props.running || props.mapping)
const archivedMaps = computed(() => props.maps.filter(map => map.archived))
const demonstrationMaps = computed(() => props.maps.filter(map => !map.archived))
const canPick = computed(() => Boolean(props.mapId) && !workLocked.value && (props.poseMapReady || props.picking))
const validCandidate = computed(() => Boolean(props.candidate
  && [props.candidate.x, props.candidate.y, props.candidate.yaw].every(Number.isFinite)))
const canConfirm = computed(() => (props.archivePreview || props.connected) && !props.emergency && canPick.value && validCandidate.value)
const routeWarning = computed(() => props.patrol && props.routeId
  ? routeFeatureBlock(props.routes.find(item => item.id === props.routeId), verified.charge) : '')
const canStartRoute = computed(() => props.connected && props.localized && Boolean(props.mapId && props.routeId)
  && !workLocked.value && !props.picking && !props.emergency && !props.navigationDisabled && !props.archivePreview)
const canStartMapping = computed(() => props.connected && !props.emergency && !workLocked.value && !props.archivePreview)
const canSaveMapping = computed(() => props.connected && props.mapping && Boolean(mapName.value.trim()))
const liveMappingBlock = computed(() => props.mappingControls
  ? props.mapping ? props.mappingControls.stopBlock : props.mappingControls.startBlock
  : '正在读取地图操作状态')
const canMove = computed(() => props.connected && props.localized && !workLocked.value && !props.picking && !props.emergency && !props.archivePreview)
const canUseWasd = computed(() => props.keyboardEnabled && tab.value === 'manual' && canMove.value)
const format = (value) => value.toFixed(2)
const activeTask = computed(() => props.patrol?.active)
const runningProgress = computed(() => {
  const task = activeTask.value
  const total = Number.isInteger(task?.totalPoints) && task.totalPoints > 0 ? task.totalPoints : 0
  if (!total || !Number.isInteger(task.completedPoints)) return null
  const completed = Math.max(0, Math.min(total, task.completedPoints))
  const point = Number.isInteger(task.currentPointIndex) && task.currentPointIndex >= 0 && task.currentPointIndex < total
    ? task.currentPointIndex + 1 : null
  return { completed, total, point }
})
const preflightActionLabel = computed(() => ({
  refresh: props.patrol?.preflightRefreshing ? '正在刷新…' : '刷新巡检状态',
  relocate: '地图点选重定位', 'exit-relocation': '退出重定位点选', routes: '配置巡检路线',
  mapping: '查看建图状态', details: '核对操作状态',
})[props.patrolPreflight?.action])

function handlePreflightAction() {
  switch (props.patrolPreflight?.action) {
    case 'refresh': emit('refresh-patrol'); break
    case 'relocate':
    case 'exit-relocation': emit('pick-pose'); break
    case 'routes': emit('configure-routes'); break
    case 'mapping': goTo('mapping', true); break
    case 'details': emit('review-operation'); break
  }
}

function emergencyHint(action) {
  if (props.archivePreview) return action === 'navigation'
    ? '请先解除模拟急停，再确认预览位姿或播放路线。归档预览无需连接。'
    : '请先解除模拟急停，并切换到演示地图。'
  const steps = []
  if (!props.connected) steps.push('连接模拟设备')
  if (action !== 'mapping') {
    if (!props.localized) steps.push('完成定位')
    else if (props.picking) steps.push('完成或退出点选')
  }
  return '请先解除模拟急停。' + (steps.length ? '解除后仍需' + steps.join('并') + '。' : '')
}

const navigationHint = computed(() => {
  if (props.emergency) return emergencyHint('navigation')
  if (props.archivePreview) {
    if (!props.poseMapReady && !props.picking) return '当前视图的地图可用后即可点选。'
    if (props.picking) return '在地图上按下选坐标，拖动设定朝向。'
    if (props.routes.length) return '选择巡检路线后，可在二维栅格或三维点云中预览。'
    return props.localized ? '' : '可在归档地图上点选并确认预览位姿。'
  }
  if (props.running) return '正在执行巡检路线。'
  if (!props.connected) return '连接设备后可确认位姿和启动导航。'
  if (props.mapping) return '保存建图后可启动导航。'
  if (!props.localized || props.picking) return '在地图上选择位置和朝向，再确认位姿。'
  if (!props.routes.length) return '请先配置当前地图的巡检路线。'
  if (!props.routeId) return '请选择与当前地图对应的巡检路线。'
  if (props.navigationDisabled) return '当前路线或地图暂不可用于导航。'
  return ''
})

const jogHint = computed(() => {
  if (props.emergency) return emergencyHint('manual')
  if (props.archivePreview) return '切换到演示地图后可遥控模拟设备。'
  if (!props.connected) return '连接设备后可遥控。'
  if (workLocked.value) return '正在巡检或建图，遥控暂停。'
  if (props.picking) return '完成或退出地图点选后可遥控。'
  if (!props.localized) return '确认位姿后可遥控。'
  return canUseWasd.value ? '按住方向键或 W A S D 移动，松开即停。' : '按住方向键移动，松开即停。'
})

const mappingHint = computed(() => {
  if (props.emergency) return emergencyHint('mapping')
  if (props.archivePreview) return '切换到演示地图后可开始模拟建图。'
  if (!props.connected) return '连接设备后可采集地图。'
  if (props.mapping) return '采集完成后填写地图名称并保存。'
  if (props.running) return '停止巡检后可开始建图。'
  return '开始建图后，在地图区观察采集结果。'
})

function goTo(id, focus = false) {
  if (!tabs.some((entry) => entry.id === id)) return
  if (id !== tab.value) {
    endMotion()
    if (props.liveMode) emit('live-tab', id)
  }
  tab.value = id
  if (focus) tabList.value?.querySelector(`[data-tab="${id}"]`)?.focus()
}

defineExpose({ openTab: goTo })

function chooseTab(event) {
  const current = tabs.findIndex((entry) => entry.id === tab.value)
  let next
  if (event.key === 'ArrowRight') next = (current + 1) % tabs.length
  else if (event.key === 'ArrowLeft') next = (current + tabs.length - 1) % tabs.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = tabs.length - 1
  else return
  event.preventDefault()
  goTo(tabs[next].id, true)
}

function beginMotion(id, key, source) {
  if (!canMove.value || hold.value) return
  const direction = directions.find((entry) => entry.id === id)
  if (!direction) return
  hold.value = { id, key, source }
  emit('move', { linear: direction.linear * Number(linearSpeed.value), angular: direction.angular * 0.8 })
}

function endMotion() {
  if (!hold.value) return
  hold.value = null
  emit('release')
}

function onPointerDown(event, id) {
  if (event.button !== 0 || hold.value || !canMove.value) return
  if (event.isTrusted) event.currentTarget.setPointerCapture?.(event.pointerId)
  beginMotion(id, event.pointerId, 'pointer')
}

function onPointerEnd(event) {
  if (hold.value?.source === 'pointer' && hold.value.key === event.pointerId) endMotion()
}

function onKeyDown(event) {
  const key = event.key.toLowerCase()
  const focusedDirection = event.target.dataset?.direction
  const id = arrowDirections[event.key] || ([' ', 'enter'].includes(key) && focusedDirection)
  if (!id || event.altKey || event.ctrlKey || event.metaKey) return
  event.preventDefault()
  if (!event.repeat) beginMotion(id, key, 'key')
}

function wasdKey(event) {
  const key = event.code?.match(/^Key([WASD])$/)?.[1] || event.key
  return key.toLowerCase()
}

function isEditableTarget(target) {
  return Boolean(target?.isContentEditable || target?.closest?.(editableSelector))
}

function onWasdDown(event) {
  if (!canUseWasd.value || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey
    || isEditableTarget(event.target)) return
  const key = wasdKey(event)
  if (!Object.hasOwn(wasdDirections, key)) return
  event.preventDefault()
  if (!event.repeat) beginMotion(wasdDirections[key], key, 'wasd')
}

function onKeyUp(event) {
  const source = hold.value?.source
  if ((source === 'key' && hold.value.key === event.key.toLowerCase())
    || (source === 'wasd' && hold.value.key === wasdKey(event))) {
    event.preventDefault()
    endMotion()
  }
}

function onGlobalFocus(event) {
  if (hold.value?.source === 'wasd' && isEditableTarget(event.target)) endMotion()
}

function onFocusOut(event) {
  if (hold.value?.source === 'key' && !event.currentTarget.contains(event.relatedTarget)) endMotion()
}

function onVisibilityChange() {
  if (document.hidden) endMotion()
}

watch(canMove, (enabled) => { if (!enabled) endMotion() }, { flush: 'sync' })
watch(canUseWasd, (enabled) => { if (!enabled && hold.value?.source === 'wasd') endMotion() }, { flush: 'sync' })
watch(() => props.mapping, (mapping) => { if (!mapping) mapName.value = '' })

onMounted(() => {
  if (props.liveMode) return
  window.addEventListener('blur', endMotion)
  window.addEventListener('pointerup', onPointerEnd)
  window.addEventListener('pointercancel', onPointerEnd)
  window.addEventListener('keydown', onWasdDown)
  window.addEventListener('keyup', onKeyUp)
  document.addEventListener('focusin', onGlobalFocus)
  document.addEventListener('visibilitychange', onVisibilityChange)
})

onBeforeUnmount(() => {
  if (props.liveMode) return
  endMotion()
  window.removeEventListener('blur', endMotion)
  window.removeEventListener('pointerup', onPointerEnd)
  window.removeEventListener('pointercancel', onPointerEnd)
  window.removeEventListener('keydown', onWasdDown)
  window.removeEventListener('keyup', onKeyUp)
  document.removeEventListener('focusin', onGlobalFocus)
  document.removeEventListener('visibilitychange', onVisibilityChange)
})
</script>

<template>
  <section class="control-deck" aria-label="巡检控制台">
    <header class="deck-head">
      <h2>巡检控制</h2>
      <span class="deck-link" :class="{ 'is-connected': connected }">
        <i aria-hidden="true"></i>{{ connected ? '已连接' : '未连接' }}
      </span>
    </header>

    <div ref="tabList" class="deck-tabs" role="tablist" aria-label="控制模式" @keydown="chooseTab">
      <button v-for="entry in tabs" :id="`${deckId}-${entry.id}-tab`" :key="entry.id" type="button" role="tab"
        :data-tab="entry.id" :aria-controls="`${deckId}-${entry.id}`" :aria-selected="tab === entry.id"
        :tabindex="tab === entry.id ? 0 : -1" @click="goTo(entry.id)">
        <span aria-hidden="true">{{ entry.icon }}</span>{{ entry.label }}
      </button>
    </div>

    <template v-if="liveMode">
      <div v-show="tab === 'navigation'" :id="`${deckId}-navigation`" class="deck-body" role="tabpanel"
        :aria-labelledby="`${deckId}-navigation-tab`">
        <div class="deck-fields">
          <slot name="current-map" />
          <section class="deck-block" aria-label="重定位">
            <div class="block-head"><h3>重定位</h3><span class="deck-status" :class="{ 'is-ready': localized && !picking }">
              {{ picking ? '地图点选中' : localized ? '已定位' : '待定位' }}
            </span></div>
            <dl v-if="validCandidate" class="pose-grid">
              <div><dt>X（m）</dt><dd>{{ format(candidate.x) }}</dd></div>
              <div><dt>Y（m）</dt><dd>{{ format(candidate.y) }}</dd></div>
              <div><dt>朝向（°）</dt><dd>{{ format(candidate.yaw * 180 / Math.PI) }}</dd></div>
            </dl>
            <div class="deck-pair">
              <button type="button" class="deck-btn" :aria-pressed="picking" :disabled="(!poseMapReady && !picking) || relocationStatus?.pending"
                @click="emit('pick-pose')">{{ picking ? '退出点选' : '地图点选' }}</button>
              <button type="button" class="deck-btn" :disabled="!picking || !validCandidate || !!relocationBlock || relocationStatus?.pending"
                @click="emit('confirm-pose')">确认重定位</button>
            </div>
            <p v-if="relocationStatus?.pending" class="deck-hint" role="status">正在提交重定位…</p>
            <p v-else-if="relocationStatus?.error" class="deck-hint" role="alert">{{ relocationStatus.error }}</p>
            <p v-else-if="relocationBlock" class="deck-hint" role="status">{{ relocationBlock }}</p>
            <p v-else-if="relocationStatus?.message" class="deck-hint" role="status">{{ relocationStatus.message }}</p>
          </section>
          <div class="deck-route-field">
            <div class="deck-route-heading">
              <label :for="`${deckId}-route`">选择巡检路线</label>
              <button type="button" class="deck-btn deck-route-configure" @click="emit('configure-routes')">配置巡检路线</button>
            </div>
            <select :id="`${deckId}-route`" :value="routeId" :disabled="!routes.length || patrol?.busy || !!patrol?.active"
              @change="emit('route-change', $event.target.value)">
              <option value="">{{ routes.length ? '请选择巡检路线' : routeStatus ? '请核对路线状态' : '当前地图暂无路线' }}</option>
              <option v-for="item in routes" :key="item.id" :value="item.id">{{ item.name }}</option>
            </select>
            <p v-if="routeWarning && patrolPreflight?.reason !== routeWarning" class="deck-hint" role="status">{{ routeWarning }}</p>
            <p v-if="routeStatus" class="deck-hint" role="status">{{ routeStatus }}</p>
            <button v-if="reviewRoute" type="button" class="deck-btn" :title="reviewRoute.name"
              @click="emit('review-route', reviewRoute.id)">核对待同步路线</button>
          </div>
        </div>
        <section v-if="activeTask" class="deck-block patrol-active" aria-label="当前巡检" data-testid="patrol-active">
          <div class="block-head"><h3>{{ activeTask.route?.name || '当前巡检' }}</h3><span class="deck-status" role="status">{{ patrol.taskStatus }}</span></div>
          <div v-if="runningProgress" class="patrol-progress" data-testid="patrol-progress">
            <progress aria-label="巡检点位进度" :value="runningProgress.completed" :max="runningProgress.total" />
            <span>已完成 {{ runningProgress.completed }} / {{ runningProgress.total }} 点<span v-if="runningProgress.point !== null"> · 当前第 {{ runningProgress.point }} 点</span></span>
          </div>
          <div class="deck-pair">
            <button v-if="activeTask.status === 'PAUSED'" type="button" class="deck-btn deck-primary" data-testid="patrol-resume"
              :disabled="!!patrol.actionBlock('resume')" @click="emit('patrol-action', 'resume')">{{ patrol.acting === 'resume' ? '正在继续…' : '继续' }}</button>
            <button v-else type="button" class="deck-btn" data-testid="patrol-pause"
              :disabled="!!patrol.actionBlock('pause')" @click="emit('patrol-action', 'pause')">{{ patrol.acting === 'pause' ? '正在暂停…' : '暂停' }}</button>
            <button type="button" class="deck-btn deck-stop" data-testid="patrol-cancel"
              :disabled="!!patrol.actionBlock('cancel')" @click="emit('patrol-action', 'cancel')">{{ patrol.acting === 'cancel' ? '正在取消…' : '取消巡检' }}</button>
          </div>
          <p v-if="activeTask.holdGuidance" class="deck-hint" role="status">{{ activeTask.holdGuidance }}</p>
          <p v-if="patrol.actionBlock(activeTask.status === 'PAUSED' ? 'resume' : 'cancel')" class="deck-hint" role="status">
            {{ patrol.actionBlock(activeTask.status === 'PAUSED' ? 'resume' : 'cancel') }}
          </p>
          <button v-if="!patrol.busy && patrol.actionBlock('cancel').includes('刷新巡检状态')" class="deck-btn" type="button"
            :disabled="patrol.preflightRefreshing" @click="emit('refresh-patrol')">刷新巡检状态</button>
        </section>
        <template v-else>
          <p v-if="patrol?.taskForDisplay && (!routeId || patrol.taskForDisplay.route?.id === routeId)" class="deck-hint" role="status">
            {{ patrol.taskForDisplay.route?.name || '上次巡检' }} · {{ patrol.taskStatus }}
          </p>
          <button type="button" class="deck-btn deck-primary" :disabled="!routeId || !!patrolPreflight || !!patrol?.busy || !!patrol?.preflightRefreshing" @click="emit('start-route')">
            {{ patrol?.checking ? '正在启动…' : '开始巡检' }}
          </button>
          <div v-if="patrolPreflight" class="patrol-preflight" data-testid="patrol-preflight">
            <p class="deck-hint" role="status">{{ patrolPreflight.reason }}</p>
            <button v-if="preflightActionLabel" type="button" class="deck-btn" data-testid="patrol-preflight-action"
              :disabled="patrol?.preflightRefreshing" @click="handlePreflightAction">{{ preflightActionLabel }}</button>
          </div>
        </template>
        <p v-if="patrol?.feedback" class="deck-hint" role="alert">{{ patrol.feedback }}</p>
        <div v-if="activeTask || patrol?.pending || patrol?.dockNeedsReadback && patrolPreflight?.action !== 'details'" class="deck-pair">
          <button type="button" class="deck-btn" @click="emit('patrol-control')">巡检控制</button>
          <button v-if="activeTask && patrol.needsReview" type="button" class="deck-btn" @click="emit('review-operation')">核对操作状态</button>
        </div>
        <PendingLaunchReview />
        <slot name="topic-recording" />
      </div>

      <form v-show="tab === 'mapping'" :id="`${deckId}-mapping`" class="deck-body" role="tabpanel"
        :aria-labelledby="`${deckId}-mapping-tab`" @submit.prevent="mappingControls && !mappingControls.startBlock && mapName.trim() && emit('start-map', mapName.trim())">
        <section class="deck-block" aria-label="建图状态">
          <div class="block-head"><h3>地图采集</h3><span class="deck-status" :class="{ 'is-ready': mapping }">{{ mapping ? '建图中' : mappingControls?.known ? '待采集' : '正在核对状态' }}</span></div>
          <label>地图名称
            <input v-if="mapping" :value="mappingControls?.name" disabled placeholder="设备上的建图会话" />
            <input v-else v-model="mapName" type="text" maxlength="112" autocomplete="off" spellcheck="false"
              placeholder="例如 workshop-01" :disabled="!!mappingControls?.pending || !!mappingControls?.uncertain" />
          </label>
          <button v-if="!mapping" type="submit" class="deck-btn deck-primary" :disabled="!!liveMappingBlock || !mapName.trim()"
            :title="liveMappingBlock || (!mapName.trim() ? '请先输入地图名称' : undefined)" :aria-describedby="`${deckId}-mapping-status`">开始建图</button>
          <button v-else type="button" class="deck-btn deck-primary" :disabled="!!mappingControls?.stopBlock" @click="emit('save-map')">停止并保存地图</button>
          <button v-if="mappingControls?.applyName" type="button" class="deck-btn" :disabled="!!mappingControls.pending || !!mappingControls.applyBlock" @click="emit('apply-saved-map')">激活「{{ mappingControls.applyName }}」并重启定位</button>
        </section>
        <p :id="`${deckId}-mapping-status`" class="deck-hint" role="status">{{ mappingControls?.pending ? '正在处理地图操作…'
          : liveMappingBlock || mappingControls?.message || (mapping ? '三维场景显示实时雷达点云。' : '输入地图名称后开始采集。') }}</p>
        <p v-if="mappingControls?.error" class="deck-hint" role="alert">{{ mappingControls.error }}</p>
        <button v-if="liveMappingBlock && !mappingControls?.pending" type="button" class="deck-btn" :disabled="mappingControls?.refreshing"
          @click="emit('refresh-map-status')">{{ mappingControls?.refreshing ? '正在刷新地图状态…' : '刷新地图状态' }}</button>
        <button v-if="mappingControls?.canRelease" type="button" class="deck-btn" :disabled="!mappingControls.canRelease" @click="emit('release-map-operation')">{{ mappingControls.releaseLabel }}</button>
        <button type="button" class="deck-btn" @click="emit('live-destination', 'maps')">实机地图管理</button>
      </form>

      <div v-show="tab === 'manual'" :id="`${deckId}-manual`" class="deck-body" role="tabpanel"
        :aria-labelledby="`${deckId}-manual-tab`">
        <slot name="live-manual" />
      </div>
    </template>
    <template v-else>
    <div v-show="tab === 'navigation'" :id="`${deckId}-navigation`" class="deck-body" role="tabpanel"
      :aria-labelledby="`${deckId}-navigation-tab`">
      <div class="deck-fields">
        <label>演示地图
          <select :value="mapId" :disabled="workLocked || !maps.length" @change="emit('map-change', $event.target.value)">
            <option value="" disabled>{{ maps.length ? '请选择巡检地图' : '暂无地图' }}</option>
            <optgroup v-if="archivedMaps.length" label="已有地图">
              <option v-for="item in archivedMaps" :key="item.id" :value="item.id">{{ item.label }}</option>
            </optgroup>
            <optgroup v-if="demonstrationMaps.length" label="演示地图">
              <option v-for="item in demonstrationMaps" :key="item.id" :value="item.id">{{ item.label }}</option>
            </optgroup>
          </select>
        </label>

        <section class="deck-block" aria-label="重定位">
          <div class="block-head">
            <h3>重定位</h3>
            <span class="deck-status" :class="{ 'is-ready': localized && !picking }">{{ picking ? '地图点选中' : archivePreview ? (localized ? '已确认预览位姿' : '归档预览') : localized ? '已定位' : '待定位' }}</span>
          </div>
          <dl v-if="validCandidate" class="pose-grid">
            <div><dt>X（m）</dt><dd>{{ format(candidate.x) }}</dd></div>
            <div><dt>Y（m）</dt><dd>{{ format(candidate.y) }}</dd></div>
            <div><dt>朝向（°）</dt><dd>{{ format(candidate.yaw * 180 / Math.PI) }}</dd></div>
          </dl>
          <div class="deck-pair">
            <button type="button" class="deck-btn" :aria-pressed="picking" :disabled="!canPick" @click="emit('pick-pose')">
              {{ picking ? '退出点选' : '地图点选' }}
            </button>
            <button type="button" class="deck-btn" :disabled="!canConfirm" @click="emit('confirm-pose')">确认位姿</button>
          </div>
        </section>

        <div class="deck-route-field">
          <div class="deck-route-heading">
            <label :for="`${deckId}-route`">选择巡检路线</label>
            <button type="button" class="deck-btn deck-route-configure" @click="emit('configure-routes')">配置仿真路线</button>
          </div>
          <select :id="`${deckId}-route`" :value="routeId" :disabled="workLocked || !routes.length"
            @change="emit('route-change', $event.target.value)">
            <option value="" disabled>{{ routes.length ? '请选择巡检路线' : '请先配置巡检路线' }}</option>
            <option v-for="item in routes" :key="item.id" :value="item.id">{{ item.label }}</option>
          </select>
        </div>
      </div>

      <button v-if="running" type="button" class="deck-btn deck-stop" @click="emit('stop-route')">停止巡检</button>
      <button v-else type="button" class="deck-btn deck-primary" :disabled="!canStartRoute" @click="emit('start-route')">切换地图并开始导航</button>
      <p v-if="navigationHint" class="deck-hint" role="status">{{ navigationHint }}</p>
    </div>

    <form v-show="tab === 'mapping'" :id="`${deckId}-mapping`" class="deck-body" role="tabpanel"
      :aria-labelledby="`${deckId}-mapping-tab`" @submit.prevent="canSaveMapping && emit('save-map', mapName.trim())">
      <section class="deck-block" aria-label="建图状态">
        <div class="block-head">
          <h3>地图采集</h3>
          <span class="deck-status" :class="{ 'is-ready': mapping }">{{ mapping ? '建图中' : '待采集' }}</span>
        </div>
        <button type="button" class="deck-btn" :disabled="!canStartMapping" @click="emit('start-map')">开始建图</button>
      </section>
      <label>新地图名称
        <input v-model="mapName" type="text" maxlength="60" placeholder="输入地图名称" :disabled="!mapping || !connected" />
      </label>
      <button type="submit" class="deck-btn deck-primary" :disabled="!canSaveMapping">停止并保存地图</button>
      <p class="deck-hint" role="status">{{ mappingHint }}</p>
    </form>

    <div v-show="tab === 'manual'" :id="`${deckId}-manual`" class="deck-body" role="tabpanel"
      :aria-labelledby="`${deckId}-manual-tab`">
      <label class="drive-speed">
        <span>线速度 <strong>{{ format(linearSpeed) }} m/s</strong></span>
        <input v-model.number="linearSpeed" aria-label="遥控线速度" type="range" min="0.1" max="0.6" step="0.05" :disabled="!canMove || Boolean(hold)" />
      </label>
      <div class="jog-pad" role="group" aria-label="按住控制行进方向" @keydown="onKeyDown" @focusout="onFocusOut">
        <button v-for="direction in directions" :key="direction.id" type="button" class="deck-btn jog-key"
          :data-direction="direction.id" :aria-label="direction.label" :aria-pressed="hold?.id === direction.id"
          :disabled="!canMove" @pointerdown="onPointerDown($event, direction.id)" @lostpointercapture="onPointerEnd">
          <span aria-hidden="true">{{ direction.sign }}</span><small>{{ direction.label }}</small>
        </button>
        <button type="button" class="deck-btn jog-stop" @click="endMotion">停止</button>
      </div>
      <p class="deck-hint" role="status">{{ jogHint }}</p>
    </div>
    </template>
  </section>
</template>

<style scoped>
.control-deck {
  --deck-surface: var(--panel, #151c24);
  --deck-rule: var(--line, #2c3642);
  --deck-fg: var(--text, #e6edf1);
  --deck-dim: var(--muted, #91a1b3);
  --deck-accent: var(--accent);
  container-type: inline-size;
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--deck-rule);
  border-radius: 12px;
  background: var(--deck-surface);
  color: var(--deck-fg);
}
.deck-head, .block-head, .drive-speed span {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.deck-head h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
}
.deck-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--deck-dim);
  white-space: nowrap;
  font-size: 12px;
}
.deck-link i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--subtle);
}
.deck-link.is-connected { color: var(--status-ok); }
.deck-link.is-connected i { background: var(--status-ok); }
.deck-tabs {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 3px;
  padding: 3px;
  margin: 8px 0;
  border: 1px solid var(--deck-rule);
  border-radius: 8px;
  background: var(--inset);
}
.deck-tabs button {
  display: inline-flex;
  min-width: 0;
  min-height: 29px;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 4px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--deck-dim);
  font: inherit;
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
}
.deck-tabs button span { font-size: 15px; line-height: 1; }
.deck-tabs button[aria-selected=true] {
  border-color: var(--accent-line);
  background: var(--accent-fill);
  color: var(--deck-accent);
}
.deck-body, .deck-fields, .deck-block { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 8px; }
.control-deck, .control-deck :deep(.current-map), .control-deck :deep(.current-map label) { min-width: 0; grid-template-columns: minmax(0, 1fr); }
.control-deck :deep(select), .deck-hint { max-width: 100%; overflow-wrap: anywhere; }
.deck-block {
  padding: 8px;
  border: 1px solid var(--deck-rule);
  border-radius: 7px;
  background: var(--inset);
}
.block-head h3 { margin: 0; font-size: 13px; font-weight: 620; }
.deck-status {
  color: var(--deck-dim);
  font-size: 11px;
  white-space: nowrap;
}
.deck-status.is-ready { color: var(--status-ok); }
.control-deck label, .control-deck :deep(.current-map label) {
  display: grid;
  min-width: 0;
  gap: 5px;
  color: var(--deck-dim);
  font-size: 12px;
}
.control-deck select, .control-deck input[type=text], .control-deck :deep(.current-map select) {
  min-width: 0;
  min-height: 32px;
  width: 100%;
  box-sizing: border-box;
  padding: 4px 8px;
  border: 1px solid var(--field-line);
  border-radius: 6px;
  background: var(--field);
  color: var(--deck-fg);
  font: inherit;
  font-size: 13px;
}
.control-deck select:disabled, .control-deck input:disabled, .control-deck :deep(.current-map select:disabled) { opacity: 0.65; }
.deck-route-field { display: grid; min-width: 0; gap: 5px; }
.deck-route-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px 8px; }
.deck-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.deck-btn {
  min-width: 0;
  min-height: 30px;
  padding: 6px 7px;
  border: 1px solid var(--field-line);
  border-radius: 6px;
  background: var(--field);
  color: var(--deck-fg);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.deck-btn:not(:disabled):hover { background: var(--surface-hover); }
.deck-btn.deck-route-configure {
  min-height: 26px;
  margin-inline-start: auto;
  padding: 3px 6px;
  border-color: var(--accent-line);
  color: var(--deck-accent);
  white-space: nowrap;
}
.deck-btn[aria-pressed=true], .deck-btn[aria-pressed=true]:hover {
  border-color: var(--deck-accent);
  color: var(--deck-accent);
  background: var(--accent-fill);
}
.deck-primary, .deck-primary:not(:disabled):hover {
  border-color: var(--deck-accent);
  background: var(--deck-accent);
  color: var(--accent-text);
}
.deck-primary:not(:disabled):hover { filter: brightness(1.1); }
.deck-stop:not(:disabled) { color: var(--danger); border-color: var(--danger-line); }
.deck-btn:disabled { cursor: not-allowed; opacity: 0.46; }
.control-deck :is(button, input, select):focus-visible {
  outline: 2px solid var(--deck-accent);
  outline-offset: 2px;
}
.deck-hint { margin: 0; color: var(--deck-dim); font-size: 12px; line-height: 1.5; }
.patrol-active h3 { overflow-wrap: anywhere; }
.patrol-progress { display: grid; gap: 4px; color: var(--deck-dim); font-size: 12px; }
.patrol-progress progress { width: 100%; height: 6px; accent-color: var(--deck-accent); }
.patrol-preflight { display: flex; flex-wrap: wrap; gap: 5px 8px; align-items: center; }
.patrol-preflight .deck-btn { min-height: 26px; padding: 3px 6px; }
.pose-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
  font-variant-numeric: tabular-nums;
}
.pose-grid dt { font-size: 10px; color: var(--deck-dim); }
.pose-grid dd { margin: 3px 0 0; color: var(--deck-fg); font: 12px ui-monospace, monospace; overflow-wrap: anywhere; }
.drive-speed strong { color: var(--deck-fg); font: 12px ui-monospace, monospace; }
.drive-speed input { width: 100%; margin: 3px 0; accent-color: var(--deck-accent); }
.jog-pad {
  display: grid;
  width: min(230px, 100%);
  margin-inline: auto;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  grid-template-areas: '. forward .' 'left stop right' '. reverse .';
  gap: 5px;
}
.jog-key { min-height: 52px; display: grid; justify-items: center; align-content: center; gap: 3px; touch-action: none; user-select: none; }
.jog-key span { color: currentColor; font-size: 17px; line-height: 1; }
.jog-key small { color: var(--deck-dim); font-size: 10px; }
.jog-key[data-direction=forward] { grid-area: forward; }
.jog-key[data-direction=left] { grid-area: left; }
.jog-key[data-direction=right] { grid-area: right; }
.jog-key[data-direction=reverse] { grid-area: reverse; }
.jog-stop { grid-area: stop; border-color: var(--danger-line); background: var(--danger-surface); color: var(--danger); }
@container (max-width: 210px) {
  .deck-head h2 { font-size: 15px; }
  .deck-tabs button span { display: none; }
  .deck-body, .deck-fields, .deck-block { gap: 8px; }
  .deck-block { padding: 8px; }
  .deck-pair { gap: 5px; }
  .deck-btn { padding-inline: 4px; }
  .pose-grid { gap: 4px; }
  .pose-grid dd { font-size: 10px; }
}
</style>
