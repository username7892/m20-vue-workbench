<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { HttpError } from './api'
import type { createPointCloudView } from './pointCloudView'
import { readMapPointCloud } from './readMapAssets'

const props = defineProps<{ mapId?: string }>()
const panel = ref<HTMLElement>()
const viewport = ref<HTMLElement>()
const pointSize = ref(1.8)
const reload = ref(0)
const message = ref('请选择地图')
const count = ref(0)
const heightRange = ref('')
const gridStep = ref('')
const fullscreen = ref(false)
const canFullscreen = document.fullscreenEnabled
let view: ReturnType<typeof createPointCloudView> | undefined

watch([() => props.mapId, reload], async ([mapId], _, onCleanup) => {
  count.value = 0
  message.value = mapId ? '正在加载处理后的点云…' : '请选择地图'
  if (!mapId) return
  const request = new AbortController()
  const { signal } = request
  onCleanup(() => {
    request.abort()
    view?.dispose()
    view = undefined
  })
  try {
    const response = await fetch(`/api/map/point-cloud/${encodeURIComponent(mapId)}`, { signal })
    if (signal.aborted) return
    let xyz: Float32Array
    if (response.status === 204 || response.status === 404) {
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
    const renderer = await import('./pointCloudView')
    if (signal.aborted || !viewport.value) return
    try {
      view = renderer.createPointCloudView(viewport.value, xyz, pointSize.value)
    } catch {
      message.value = '无法开启 3D 渲染，请检查浏览器 WebGL 设置'
      return
    }
    heightRange.value = view.heightRange
    gridStep.value = view.gridStep
    count.value = xyz.length / 3
    message.value = ''
  } catch (error) {
    if (!signal.aborted) message.value = error instanceof HttpError && error.status === 404 ? '此地图暂无点云' : '点云加载失败，请刷新重试'
  }
}, { immediate: true, flush: 'post' })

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
      <h3>3D 点云</h3>
      <button v-if="canFullscreen" type="button" :disabled="!count" @click="toggleFullscreen">
        {{ fullscreen ? '退出全屏' : '全屏' }}
      </button>
    </header>
    <div class="cloud-stage">
      <div ref="viewport" class="cloud-viewport" :class="{ ready: count }"></div>
      <div v-if="message" class="cloud-status" role="status">{{ message }}</div>
      <div v-if="count" class="cloud-overlay">
        <span>{{ gridStep }}</span>
        <span class="point-count">{{ count.toLocaleString('zh-CN') }} 点</span>
      </div>
    </div>
    <div class="cloud-meta">
      <span v-if="mapId" class="map-name" :title="mapId">{{ mapId }}</span>
      <span v-if="count" class="height-legend" :title="`按点的高度着色：${heightRange}`">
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
.cloud-header h3 { margin: 0; font-size: 14px; }
.cloud-preview button { min-height: 34px; padding: 4px 8px; font-size: 12px; white-space: nowrap; }
.cloud-stage { position: relative; overflow: hidden; border: 1px solid #2b4459; border-radius: 6px; background: radial-gradient(ellipse at 50% 40%, #172e43, #08121e 78%); }
.cloud-viewport { height: 94px; }
.cloud-viewport.ready { height: 256px; }
.cloud-viewport :deep(canvas) { display: block; width: 100%; height: 100%; cursor: grab; }
.cloud-viewport :deep(canvas:active) { cursor: grabbing; }
.cloud-status { position: absolute; inset: 0; display: grid; place-items: center; padding: 10px; color: #a4b8cd; text-align: center; }
.cloud-overlay { position: absolute; inset: auto 8px 7px; display: flex; justify-content: space-between; pointer-events: none; }
.cloud-overlay span { padding: 1px 5px; background: #08121ed9; border-radius: 3px; color: #c3d6e8; font: 10px/1.7 ui-monospace, monospace; }
.cloud-meta { justify-content: space-between; flex-wrap: wrap; margin-top: 7px; font-size: 11px; color: var(--ui-muted, #a4b8cd); }
.map-name { overflow: hidden; max-width: 100%; text-overflow: ellipsis; white-space: nowrap; }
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
