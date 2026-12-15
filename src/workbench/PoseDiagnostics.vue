<script setup>
import { shallowRef, watch } from 'vue'
import { createPoseWindow } from './poseWindow.js'

const props = defineProps({ pose: Object })
const series = createPoseWindow()
const summary = shallowRef(null)
watch(() => props.pose, sample => { summary.value = series.push(sample) }, { immediate: true, flush: 'sync' })

function reset() {
  series.clear()
  summary.value = null
}

function download() {
  const current = summary.value
  if (!current) return
  const data = { ...current, unit: 'm', timeBasis: 'browser reception, Unix ms',
    stationaryVerified: null, clockSyncVerified: null, samples: series.samples() }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }))
  link.download = 'M20-odom-' + current.end + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
</script>

<template>
  <details class="pose-review">
    <summary>位姿复测 · 近 30 秒</summary>
    <p v-if="summary" :title="summary.mapRevision">{{ summary.mapId }} · {{ summary.frame }}<br>
      {{ ((summary.end - summary.start) / 1000).toFixed(1) }} 秒 · {{ summary.count }} 帧 · 极差（米）</p>
    <div v-if="summary" class="ranges">
      <span v-for="(axis, key) in summary.stats" :key="key">{{ key.toUpperCase() }} {{ axis.range.toFixed(3) }}</span>
    </div>
    <p>按浏览器接收时间统计。请先确认机体静止并核对时钟，极差不能直接作为定位误差。</p>
    <div class="actions">
      <button type="button" @click="reset">重新计时</button>
      <button type="button" :disabled="!summary" @click="download">导出原始帧</button>
    </div>
  </details>
</template>

<style scoped>
.pose-review{border-top:1px solid var(--line);margin-top:8px;padding-top:7px;font-size:.74rem;overflow-wrap:anywhere}
summary{cursor:pointer;color:var(--accent)}
p{color:var(--muted);line-height:1.55;margin:7px 0}
.ranges,.actions{display:flex;gap:6px;flex-wrap:wrap;justify-content:space-between}
.ranges{font:500 .72rem var(--mono,monospace)}
button{border:1px solid var(--line);background:var(--inset);color:inherit;border-radius:4px;padding:5px 8px;cursor:pointer}
button:disabled{opacity:.5}
</style>
