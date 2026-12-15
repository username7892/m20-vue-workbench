<script setup lang="ts">
import { onBeforeUnmount, onDeactivated, ref } from 'vue'
import { HttpError, request } from './api'
import { canOpenReport, reportHref, recordStatus } from './dashboard'
import { pageTimeText } from './deviceTime'

type Sample = Record<string, unknown>
type Reading = { label: string; path: string; render: (value: Sample) => string }
const flag = (v: unknown) => v === true ? '已开启' : v === false ? '已关闭' : '未知'
const code = (v: unknown) => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(v) ? v : '未知'
const readings: Reading[] = [
  { label: '识别模式', path: 'recognition-mode', render: v => code(v.mode) + ' · ' + code(v.selectionPhase) },
  { label: '检测输入', path: 'detection-input', render: v => code(v.mode) + ' · ' + code(v.state) },
  { label: '检测执行', path: 'detection-execution', render: v => code(v.mode) + ' · ' + code(v.camera) },
  { label: '检测诊断', path: 'detections/diagnostics', render: v => v.coverage === 'UNKNOWN_TASK' ? '暂无任务样本' : code(v.coverage) },
  { label: '检测记录', path: 'detections/recording', render: v => flag(v.enabled) },
  { label: 'RFID 记录', path: 'rfid/recording', render: v => flag(v.enabled) },
  { label: '充电诊断', path: 'robot/charge', render: v => v.stale !== false ? '读数待核实' : v.state === 'CHARGING' ? '充电中' : code(v.state) },
  { label: '巡检中断处理', path: 'patrol/interruptions?limit=1', render: v => flag(v.enabled) + ' · ' + code(v.state) },
  { label: '检测预览服务', path: 'm20-detection/source', render: v => v.taskSourceLocked ? '任务已锁定前摄' : code(v.camera) + ' · ' + code(v.current) },
  { label: '手持机', path: 'rfid/scans/current', render: v => v.online === true ? '在线' : v.online === false ? '离线，等待手持机上报' : '未知' },
  { label: '回充桩位', path: 'dock-coordinates', render: v => {
    const dock = v.coordinates as Sample | undefined
    return dock?.requiresConfirmation === true ? '当前地图的接近点待确认' : dock?.requiresConfirmation === false ? '已确认' : '待核对'
  } },
  { label: '最近任务', path: 'tasks/latest', render: v => recordStatus(code(v.status)) },
]
const rows = ref<{ label: string; text: string; error?: boolean; report?: string }[]>([])
const loading = ref(false)
const updated = ref(0)
let controller: AbortController | undefined
function clear() {
  controller?.abort()
  controller = undefined
  loading.value = false
  rows.value = []
  updated.value = 0
}
onBeforeUnmount(clear)
onDeactivated(clear)

async function refresh() {
  if (loading.value) return
  const active = controller = new AbortController()
  loading.value = true
  const result = await Promise.all(readings.map(async ({ label, path, render }) => {
    try {
      const value = await request<Sample>('/api/' + path, { signal: active.signal }, 7000)
      if (value == null) return { label, text: '暂无数据' }
      if (path === 'tasks/latest' && typeof value.id === 'string' && canOpenReport(value.id)) {
        const source = value.id.startsWith('demo-') ? '演示 · ' : ''
        return { label, text: source + render(value) + ' · ' + value.id, report: reportHref(value.id) }
      }
      return { label, text: render(value) }
    } catch (error) {
      if (path === 'm20-detection/source' && error instanceof HttpError) {
        const reason = error.status === 503 ? '未配置或服务不可用' : [502,504].includes(error.status) ? 'Jetson 网络或预览服务不可达' : '读取失败'
        return { label, text: reason + ' · HTTP ' + error.status, error: true }
      }
      return { label, text: error instanceof HttpError ? '读取失败 · HTTP ' + error.status : '读取失败，请重试', error: true }
    }
  }))
  if (controller !== active) return
  rows.value = result
  updated.value = Date.now()
  loading.value = false
}
</script>

<template>
  <section class="gos-readings" aria-label="GOS 服务状态">
    <header>
      <h4>GOS 服务状态</h4>
      <small v-if="updated">上次读取 {{ pageTimeText(updated) }}</small>
      <button type="button" class="button" data-testid="gos-refresh" :disabled="loading" @click="refresh">
        {{ loading ? '正在读取…' : updated ? '刷新服务状态' : '读取服务状态' }}
      </button>
    </header>
    <p v-if="!updated">查看识别、检测输入、录制、充电和最近任务。仅读取状态。</p>
    <dl v-else aria-live="polite">
      <div v-for="row in rows" :key="row.label">
        <dt>{{ row.label }}</dt>
        <dd :class="{ error: row.error }">{{ row.text }}
          <a v-if="row.report" :href="row.report" target="_blank" rel="noopener noreferrer">查看报告 ↗</a>
        </dd>
      </div>
    </dl>
  </section>
</template>

<style scoped>
.gos-readings { border: 1px solid var(--ui-line); border-radius: var(--ui-radius); padding: 14px; }
header { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
h4, dd { margin: 0; }
button { margin-left: auto; }
dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 14px; margin-bottom: 0; }
dt, p, small { font-size: 13px; color: var(--ui-muted); }
p { margin-bottom: 0; }
dd { font-size: 14px; margin-top: 5px; overflow-wrap: anywhere; }
.error { color: var(--ui-danger); }
a { color: var(--ui-accent); }
</style>
