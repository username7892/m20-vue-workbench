<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onDeactivated, ref, shallowRef, watch } from 'vue'
import { applyMapSwitch, mapSwitchRequest } from '../workbench/workbenchMapSwitch'
import type { WorkbenchMapCatalog } from '../workbench/useWorkbenchMapCatalog'
import { legacyAvailable } from './capabilities'
import { legacyHref } from './legacy'
import { mapListIssue, selectedReading, type GridState, type MapReading } from './mapReadings'
import PointCloudPreview from './PointCloudPreview.vue'
import { consoleKey } from './store'

const props = defineProps<{
  catalog: WorkbenchMapCatalog | null
  activeReading: MapReading
  getActiveReading: () => MapReading
  selectedReading: MapReading
  grid: GridState
  now: number
  refreshReadings: () => Promise<void>
}>()
const emit = defineEmits<{ openMap: []; workbench: []; mapping: [] }>()
const store = inject(consoleKey)!
const candidate = ref('')
const name = ref('')
const localError = ref('')
const pending = ref('')
const cloud = shallowRef({ id: '', phase: 'idle', message: '' })
const listIssue = computed(() => mapListIssue(store.maps, props.now))
const maps = computed(() => listIssue.value ? [] : store.maps.data!)
const missingOnNos = computed(() => props.catalog?.maps && !listIssue.value
  ? maps.value.filter(map => !props.catalog!.maps.includes(map.id)).map(map => map.id) : [])
const target = computed(() => maps.value.find(m => m.id === candidate.value))
const targetIssue = computed(() => listIssue.value || (!candidate.value ? '请选择待操作地图'
  : !target.value ? '原地图已不可用，请重新选择' : ''))
const cloudMapId = computed(() => candidate.value ? target.value?.id : props.selectedReading.id || props.activeReading.id)
const gridVisible = computed(() => props.grid.phase === 'ready' && props.grid.displayedId === props.selectedReading.id
  && props.grid.selectedId === props.selectedReading.id ? props.grid.displayedId : '')
const gridError = computed(() => props.grid.phase === 'error' && props.grid.selectedId === props.selectedReading.id
  ? props.grid.message || '栅格加载失败' : '')
const gridLabel = computed(() => gridVisible.value || (props.selectedReading.id
  ? props.selectedReading.id + (gridError.value ? ' · 加载失败' : ' · 栅格加载中') : '待核对'))
const switchOutstanding = computed(() => Boolean(mapSwitchRequest.value || store.trackedMapSwitch()))

function optionLabel(id: string) {
  const labels = [id]
  if (missingOnNos.value.includes(id)) labels.push('仅 GOS 目录')
  if (props.activeReading.id === id) labels.push('机器人活动')
  if (props.selectedReading.id === id) labels.push(gridVisible.value ? '当前预览' : gridError.value ? '加载失败' : '栅格加载中')
  return labels.join(' · ')
}

let mounted = true
onBeforeUnmount(() => { mounted = false })
onDeactivated(() => { mounted = false })
const previewIssue = ref('')
const awaitingSelection = ref('')
watch(candidate, () => {
  previewIssue.value = ''
  awaitingSelection.value = ''
  localError.value = ''
})
watch(() => props.selectedReading.id, id => {
  if (id === awaitingSelection.value) awaitingSelection.value = ''
})

function previewReason(now = Date.now()) {
  if (pending.value || store.directOperation.pending) return '操作正在进行，请等待结果'
  if (store.directOperation.uncertain) return '上次操作结果未知，请先核实'
  return mapListIssue(store.maps, now) || targetIssue.value || store.configurationBlock()
}
const previewBlock = computed(() => previewReason(props.now))
const previewHint = computed(() => {
  const id = candidate.value
  const selected = props.selectedReading.id
  const active = props.activeReading.id
  const visible = gridVisible.value
  if (store.configuration.uncertain && store.configuration.scope === 'map-preview') {
    return `预览 ${store.configuration.target.mapKey || ''} 结果未知，请在上方只读核对，勿重复提交。`
  }
  if (pending.value === 'preview') return `正在预览 ${id}，等待读回栅格。`
  if (gridError.value) return gridError.value
  if (previewIssue.value) return previewIssue.value
  if (awaitingSelection.value && selected && selected !== awaitingSelection.value) {
    return `已提交预览 ${awaitingSelection.value}，当前仍为 ${selected}。请刷新核对。`
  }
  if (listIssue.value) return ''
  if (props.selectedReading.reason) return maps.value.length ? props.selectedReading.reason : ''
  if (!visible) return `正在预览 ${selected}，等待栅格加载。`
  if (!target.value) return ''
  if (cloud.value.id !== id || cloud.value.phase === 'loading') {
    return `正在加载 ${id} 的点云，栅格显示 ${visible}。`
  }
  if (cloud.value.phase === 'error' || cloud.value.phase === 'empty') return cloud.value.message
  if (visible === id) return `正在预览 ${id}，${active ? '机器人使用 ' + active : '机器人活动地图待核对'}。`
  if (cloud.value.phase !== 'ready' || previewBlock.value) return ''
  return `点云已显示 ${id}，栅格仍是 ${visible}。点击「预览」同步栅格，${active ? '机器人仍使用 ' + active : '机器人活动地图待核对'}。`
})

async function preview() {
  const reason = previewReason()
  if (reason) return
  const id = candidate.value
  pending.value = 'preview'
  localError.value = previewIssue.value = awaitingSelection.value = ''
  try {
    const result = await store.selectMap(id)
    if (!mounted || candidate.value !== id) return
    if (!result.ok) {
      if (!store.configuration.uncertain) previewIssue.value = `预览 ${id} 未完成 · ${store.configuration.error || '请求未被接受'}`
      return
    }
    if (selectedReading(store.maps).id !== id) awaitingSelection.value = id
  } catch (error) {
    if (mounted) previewIssue.value = error instanceof Error ? error.message : '预览结果待核对，请刷新地图与状态'
  } finally { pending.value = '' }
}

const labels = { SWITCH: '应用到机器人', RENAME: '重命名地图', DELETE: '删除地图（归档可恢复）' }
type Operation = keyof typeof labels
function operationReason(operation: Operation) {
  if (!candidate.value) return '请选择待操作地图'
  const active = props.getActiveReading()
  if (!active.id) return active.reason
  if (!store.maps.data?.some(m => m.id === candidate.value)) return '原地图已不可用，请重新选择'
  if (!props.catalog?.maps.includes(candidate.value)) return '目标不在地图目录中，请刷新核对'
  if (switchOutstanding.value) return '请先在实时工作台核对上次切图'
  const blocked = store.mapOperationBlock(operation, candidate.value)
  if (blocked) return blocked
  if (operation === 'SWITCH') return candidate.value === active.id ? '已是当前活动地图' : ''
  const selected = selectedReading(store.maps)
  if (!selected.id) return selected.reason
  if (candidate.value === active.id) return '机器人活动地图不可修改，请先切换地图'
  if (candidate.value === selected.id) return '当前预览地图不可修改，请先预览其他地图'
  if (operation === 'RENAME') {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name.value) || name.value === 'active') return '新名称须为 1–128 位字母数字，可含 . _ -，不能为 active'
    if (store.maps.data.some(map => map.id === name.value) || props.catalog.maps.includes(name.value)) return '该地图名称已存在'
  }
  return ''
}
function block(operation: Operation) {
  return pending.value ? '操作正在进行，请等待结果' : operationReason(operation)
}
async function operate(operation: Operation) {
  if (block(operation)) return
  const id = candidate.value
  const active = props.getActiveReading().id
  const selected = selectedReading(store.maps).id
  const newName = operation === 'RENAME' ? name.value : undefined
  const detail = operation === 'SWITCH'
    ? `当前活动地图 ${active}，目标地图 ${id}。应用后将改变机器人活动地图并重启定位服务，请确认现场区域与 ${id} 一致。`
    : operation === 'RENAME' ? `将 ${id} 重命名为 ${newName}，修改权威地图目录并刷新缓存。`
    : `将归档机器人权威地图 ${id} 和本机旧缓存，归档后可恢复。`
  if (!window.confirm(`确认${labels[operation]}？\n${detail}`)) return
  pending.value = operation
  localError.value = ''
  try {
    // A native confirmation can suspend updates. Always read both sources again.
    await props.refreshReadings()
    if (!mounted) return
    const reason = operationReason(operation)
    if (reason || id !== candidate.value || props.getActiveReading().id !== active ||
        (operation !== 'SWITCH' && selected !== selectedReading(store.maps).id) ||
        (operation === 'RENAME' && newName !== name.value)) {
      localError.value = `${reason || '地图信息已变化'}，本次未提交，请重新核对。`
      return
    }
    if (operation === 'SWITCH') {
      await applyMapSwitch(store, id)
      if (mounted && mapSwitchRequest.value) emit('workbench')
    } else {
      await store.mapOperation(operation, id, newName)
      if (mounted) await props.refreshReadings()
    }
  } catch (error) {
    if (mounted) localError.value = error instanceof Error ? error.message : '未获得确认结果，请核实状态'
  } finally { pending.value = '' }
}
</script>

<template>
  <section class="map-tools" aria-label="地图管理">
    <label class="map-field">待操作地图
      <select v-model="candidate" data-testid="map-candidate" :disabled="!!pending || store.configuration.pending || !!listIssue">
        <option value="">请选择地图</option>
        <option v-if="candidate && !target" :value="candidate" disabled>{{ candidate }} · {{ listIssue ? '待核对' : '已不可用' }}</option>
        <option v-for="map in maps" :key="map.id" :value="map.id">{{ optionLabel(map.id) }}</option>
      </select>
    </label>
    <small v-if="candidate.length > 20" class="candidate-name">{{ candidate }}</small>
    <p v-if="listIssue" class="map-error" role="status">{{ listIssue }}</p>
    <p v-else-if="!maps.length" class="map-help">暂无可用地图</p>
    <p v-if="missingOnNos.length" class="map-warning" role="status">仅 GOS 列出 {{ missingOnNos.join('、') }}，NOS 暂无对应地图，不能用于路线绑定或应用到实机。</p>
    <dl class="map-readings">
      <div><dt>栅格预览地图</dt><dd data-testid="map-grid-label">{{ gridLabel }}</dd></div>
      <div><dt>机器人活动地图</dt><dd data-testid="map-active-label">{{ activeReading.id || '待核对' }}</dd></div>
    </dl>
    <p v-if="activeReading.reason && !listIssue && maps.length" class="map-warning" role="status">{{ activeReading.reason }}</p>
    <p v-if="previewHint" class="map-hint" :class="{ 'map-warning': gridError || previewIssue || awaitingSelection }"
      data-testid="map-preview-hint" role="status">{{ previewHint }}</p>
    <div class="map-tool-actions">
      <button class="preview-button primary" data-testid="map-preview" :disabled="!!previewBlock" :title="previewBlock"
        :aria-describedby="previewBlock && candidate && !listIssue && !pending ? 'preview-reason' : undefined"
        @click="preview">预览（不改变机器人）</button>
      <button data-testid="map-open" @click="emit('openMap')">查看栅格</button>
    </div>
    <small id="preview-reason" v-if="previewBlock && !listIssue && candidate && !pending">{{ previewBlock }}</small>
    <div class="map-tool-actions switch-action">
      <button data-testid="map-switch" :disabled="!!block('SWITCH')" :title="block('SWITCH')" @click="operate('SWITCH')">应用到机器人</button>
      <small v-if="!block('SWITCH')">需确认，将重启定位服务</small>
      <small v-else-if="candidate && !pending && !targetIssue && !activeReading.reason && block('SWITCH') !== previewBlock">{{ block('SWITCH') }}</small>
    </div>
    <p v-if="pending && pending !== 'preview'" role="status">正在核对地图和操作结果，请勿重复提交…</p>
    <p v-if="localError" class="map-error" role="alert">{{ localError }}</p>
    <button v-if="switchOutstanding" @click="emit('workbench')">前往实时工作台核对切图</button>

    <div class="map-tool-actions">
      <button data-testid="map-workbench" @click="emit('mapping')">前往实时工作台建图</button>
      <p class="map-help" role="status">{{ store.mapSession.loading || store.mapSession.stale || !store.mapSession.data
        ? '建图状态未知，请刷新核实' : store.mapSession.data.mapping ? '正在建图或状态待核实，请停止并保存' : '当前未处于建图状态' }}</p>
      <p v-if="store.mapSession.error" class="map-error">{{ store.mapSession.error }}</p>
    </div>
    <PointCloudPreview :map-id="cloudMapId" @cloud-state="cloud = $event" />
    <details class="map-section">
      <summary>地图维护与诊断</summary>
      <p class="map-help">活动地图及当前预览地图不可重命名或删除。删除将归档权威地图与旧缓存，恢复需维护人员核实。</p>
      <label class="map-field">新地图名称
        <input v-model="name" data-testid="map-name" maxlength="128" autocomplete="off" spellcheck="false"
          placeholder="例如 yard-2026" :disabled="!!pending || store.configuration.pending">
      </label>
      <button data-testid="map-rename" :disabled="!!block('RENAME')" @click="operate('RENAME')">重命名地图</button>
      <small v-if="block('RENAME')">{{ block('RENAME') }}</small>
      <button class="archive-button" data-testid="map-delete" :disabled="!!block('DELETE')" @click="operate('DELETE')">删除地图（归档可恢复）</button>
      <small v-if="block('DELETE') && block('DELETE') !== block('RENAME')">{{ block('DELETE') }}</small>
      <a v-if="legacyAvailable('/internal.html')" :href="legacyHref('/internal.html')" target="_blank" rel="noopener noreferrer">地图诊断与重定位 ↗</a>
      <p v-else class="map-help">地图诊断与重定位 · 外部页面尚未验证</p>
    </details>
  </section>
</template>

<style scoped>
.map-tools { display: grid; gap: 12px; grid-template-columns: minmax(0, 1fr); color: var(--ui-text); font-size: 14px; line-height: 1.55; overflow-wrap: anywhere; }
.map-tools button, .map-tools input, .map-tools select { min-height: 44px; min-width: 0; max-width: 100%; font: inherit; }
.map-tools button { white-space: normal; overflow-wrap: anywhere; }
.map-tools p, .map-tools dl, .map-tools dd { margin: 0; }
.map-field, .map-section { display: grid; gap: 8px; min-width: 0; }
.map-field { font-weight: 600; }
.map-field select, .map-field input { width: 100%; padding: 8px 12px; text-overflow: ellipsis; border: 1px solid var(--ui-line); border-radius: var(--ui-radius); color: inherit; background: var(--ui-inset); }
.map-readings { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); border: 1px solid var(--ui-line); border-radius: var(--ui-radius); }
.map-readings div { min-width: 0; padding: 9px 12px; }
.map-readings div + div { border-left: 1px solid var(--ui-line); }
.map-help, .map-tools small, .map-readings dt { font-size: 12px; color: var(--ui-muted); }
.map-readings dd { font-size: 16px; font-weight: 600; margin-top: 2px; }
.map-hint, .map-warning { padding: 8px 12px; font-size: 13px; text-wrap: balance; border-radius: var(--ui-radius); background: var(--ui-info-bg); color: var(--ui-info); }
.map-warning { color: var(--ui-warning); background: var(--ui-warning-bg); }
.map-error { color: var(--ui-danger); }
.map-tool-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.map-tool-actions .preview-button { flex: 1 1 auto; }
.map-tool-actions .map-help { flex: 1 1 130px; }
.map-tools :deep(.cloud-preview) { margin-top: 0; }
.switch-action { border-top: 1px solid var(--ui-line); padding-top: 12px; }
.switch-action small { flex: 1 1 130px; }
.map-section { border-top: 1px solid var(--ui-line); padding-top: 12px; }
.map-section summary { font-weight: 600; min-height: 36px; cursor: pointer; }
.map-section a { color: var(--ui-accent); }
.map-section .archive-button { border-color: var(--ui-danger-line); }
.map-section[open] > * { margin-bottom: 8px; }
</style>
