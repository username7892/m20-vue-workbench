<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { HttpError } from './api'
import type { createPointCloudView } from './pointCloudView'
import { readMapPointCloud } from './readMapAssets'

const props = defineProps<{ mapId?: string }>()
const labels = { idle: '', loading: '加载中', ready: '已显示', empty: '暂无点云', error: '不可用' }
type CloudPhase = keyof typeof labels
const emit = defineEmits<{
  cloudState: [state: { id: string; phase: CloudPhase; message: string }]
}>()
const panel = ref<HTMLElement>()
const viewport = ref<HTMLElement>()
const pointSize = ref(1.8)
const reload = ref(0)
const phase = ref<CloudPhase>('idle')
const message = ref('请选择地图')
const count = ref(0)
const source = ref('')
const heightRange = ref('')
const gridStep = ref('')
const fullscreen = ref(false)
const canFullscreen = document.fullscreenEnabled
let view: ReturnType<typeof createPointCloudView> | undefined
let generation = 0

watch([() => props.mapId, reload], async ([mapId, refresh], _, onCleanup) => {
  const current = ++generation
  const request = new AbortController()
  const { signal } = request
  const valid = () => !signal.aborted && current === generation && props.mapId === mapId && refresh === reload.value
  function report(state: CloudPhase, text: string) {
    if (!valid()) return
    if (state !== 'ready') count.value = 0
    phase.value = state
    message.value = text
    emit('cloudState', { id: mapId || '', phase: state, message: text })
  }
  onCleanup(() => {
    request.abort()
    view?.dispose()
    view = undefined
  })
  if (!mapId) return report('idle', '请选择地图')
  report('loading', `正在加载 ${mapId} 的点云…`)
  let xyz: Float32Array
  try {
    const response = await fetch(`/api/map/point-cloud/${encodeURIComponent(mapId)}`, { signal, cache: 'no-store' })
    if (!valid()) return
    source.value = response.headers?.get('X-M20-Cloud-Source') === 'nos-pcd' ? 'NOS 地图文件' : 'GOS 点云'
    if (response.status === 204 || response.status === 404 || response.status === 422) {
      source.value = 'NOS 地图文件'
      xyz = (await readMapPointCloud(mapId, signal)).points
    } else {
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const payload = await response.arrayBuffer()
      if (!payload.byteLength || payload.byteLength % 12 !== 0 || payload.byteLength > 3_600_000) {
        throw new Error('Invalid XYZ data length')
      }
      const bytes = new DataView(payload)
      xyz = new Float32Array(payload.byteLength / 4)
      for (let index = 0; index < xyz.length; index++) {
        const value = bytes.getFloat32(index * 4, true)
        if (!Number.isFinite(value)) throw new Error('Invalid XYZ coordinate')
        xyz[index] = value
      }
    }
    if (!xyz.length || xyz.length % 3 !== 0) throw new Error('Invalid point count')
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return report('empty', `${mapId} 暂无点云`)
    return report('error', `${mapId} 的点云读取失败，请刷新重试`)
  }
  if (!valid()) return
  function renderError() {
    if (!valid()) return
    view?.dispose()
    view = undefined
    report('error', '无法开启 3D 渲染，请检查浏览器 WebGL 设置')
  }
  try {
    const renderer = await import('./pointCloudView')
    if (!valid() || !viewport.value) return
    view = renderer.createPointCloudView(viewport.value, xyz, pointSize.value, {
      onFirstFrame() {
        if (!valid() || !view) return
        heightRange.value = view.heightRange
        gridStep.value = view.gridStep
        count.value = xyz.length / 3
        report('ready', '')
      },
      onError: renderError,
    })
  } catch {
    renderError()
  }
}, { immediate: true })

watch(pointSize, size => view?.setPointSize(size))

function syncFullscreen() {
  fullscreen.value = document.fullscreenElement === panel.value
}

async function toggleFullscreen() {
  try {
    if (fullscreen.value) await document.exitFullscreen()
    else await panel.value?.requestFullscreen()
  } catch {
    syncFullscreen()
  }
}

document.addEventListener('fullscreenchange', syncFullscreen)
onBeforeUnmount(() => document.removeEventListener('fullscreenchange', syncFullscreen))
</script>

<template>
  <section ref="panel" class="cloud-preview" aria-label="3D 点云预览">
    <header class="cloud-header">
      <h3>3D 点云<template v-if="mapId"> · <span class="map-name">{{ mapId }}</span></template></h3>
      <small v-if="mapId" :data-phase="phase">{{ labels[phase] }}</small>
      <button v-if="canFullscreen" type="button" :disabled="!count && !fullscreen" @click="toggleFullscreen">
        {{ fullscreen ? '退出全屏' : '全屏' }}
      </button>
    </header>
    <div class="cloud-stage">
      <div ref="viewport" class="cloud-viewport" :class="{ ready: count }"></div>
      <div v-if="message" class="cloud-status" role="status">{{ message }}</div>
      <div v-if="count" class="cloud-overlay">
        <span>{{ source }} · {{ gridStep }}</span>
        <span class="point-count">{{ count.toLocaleString('zh-CN') }} 点</span>
      </div>
    </div>
    <div v-if="count" class="cloud-meta">
      <span class="height-legend" :title="`按点的高度着色：${heightRange}`">
        高度 <i></i><small>{{ heightRange }}</small>
      </span>
    </div>
    <div class="cloud-actions">
      <button type="button" :disabled="!count" @click="view?.frameView(true)">俯视</button>
      <button type="button" :disabled="!count" @click="view?.frameView(false)">复位</button>
      <button type="button" :disabled="!mapId" @click="reload++">刷新</button>
      <label>点大小 <input v-model.number="pointSize" type="range" min="1.4" max="4" step="0.2" :disabled="!count"></label>
    </div>
    <p v-if="count" class="cloud-help">拖动旋转 · 滚轮或双指缩放 · 右键拖动平移</p>
  </section>
</template>

<style scoped>
.cloud-preview { margin-top: 18px; padding: 12px; border: 1px solid var(--ui-line, #344553); border-radius: 8px; background: var(--ui-inset, #111d29); }
.cloud-header, .cloud-actions, .cloud-meta, .height-legend { display: flex; align-items: center; gap: 7px; }
.cloud-header { justify-content: space-between; margin-bottom: 8px; }
.cloud-header h3 { margin: 0; min-width: 0; overflow-wrap: anywhere; font-size: 14px; }
.cloud-header > small { margin-right: auto; flex-shrink: 0; color: var(--ui-muted, #a4b8cd); }
.cloud-header > small[data-phase=error] { color: var(--ui-danger, #f2ab94); }
.cloud-preview button { min-height: 34px; padding: 4px 8px; font-size: 12px; white-space: nowrap; }
.cloud-stage { position: relative; overflow: hidden; border: 1px solid #2b4459; border-radius: 6px; background: radial-gradient(ellipse at 50% 40%, #172e43, #08121e 78%); }
.cloud-viewport { height: 94px; }
.cloud-viewport.ready { height: 256px; }
.cloud-viewport :deep(canvas) { display: block; width: 100%; height: 100%; cursor: grab; }
.cloud-viewport :deep(canvas:active) { cursor: grabbing; }
.cloud-status { position: absolute; inset: 0; display: grid; place-items: center; padding: 10px; overflow: auto; overflow-wrap: anywhere; color: #a4b8cd; text-align: center; }
.cloud-overlay { position: absolute; inset: auto 8px 7px; display: flex; justify-content: space-between; pointer-events: none; }
.cloud-overlay span { padding: 1px 5px; background: #08121ed9; border-radius: 3px; color: #c3d6e8; font: 10px/1.7 ui-monospace, monospace; }
.cloud-meta { justify-content: space-between; flex-wrap: wrap; margin-top: 7px; font-size: 11px; color: var(--ui-muted, #a4b8cd); }
.height-legend i { width: 39px; height: 5px; border-radius: 4px; background: linear-gradient(90deg, #477be0, #56d5e5, #a4efc6, #ffe191); }
.height-legend small { font-size: inherit; white-space: nowrap; }
.cloud-actions { flex-wrap: wrap; margin-top: 8px; }
.cloud-actions label { display: flex; align-items: center; gap: 5px; font-size: 11px; white-space: nowrap; }
.cloud-actions input { width: 62px; accent-color: var(--ui-accent, #6edaca); }
.cloud-help { margin: 6px 0 0; color: var(--ui-muted, #a4b8cd); font-size: 11px; }
.cloud-preview:fullscreen { display: flex; flex-direction: column; margin: 0; padding: clamp(12px, 2vw, 30px); border: 0; }
.cloud-preview:fullscreen .cloud-stage { flex: 1; min-height: 0; }
.cloud-preview:fullscreen .cloud-viewport.ready { height: 100%; }
</style>
