<script setup>
import { computed } from 'vue'
import PoseDiagnostics from './PoseDiagnostics.vue'
import { Radio } from 'lucide-vue-next'

const props = defineProps({
  connected: Boolean,
  live: Boolean,
  poseIssue: String,
  pose: { type: Object, default: null },
  speed: { type: Number, default: 0 },
})

function reading(value, digits, unit) {
  return props.connected && Number.isFinite(value) ? `${value.toFixed(digits)} ${unit}` : '—'
}

const degrees = value => Number.isFinite(value) ? value * 180 / Math.PI : NaN
const positions = computed(() => [
  { label: 'X 坐标', value: reading(props.pose?.x, 2, 'm') },
  { label: 'Y 坐标', value: reading(props.pose?.y, 2, 'm') },
  ...(props.live ? [{ label: 'Z 坐标', value: reading(props.pose?.z, 2, 'm') }] : []),
  { label: '航向', value: reading(degrees(props.pose?.yaw), 1, '°') },
  { label: '横滚', value: reading(degrees(props.pose?.roll), 1, '°') },
  { label: '俯仰', value: reading(degrees(props.pose?.pitch), 1, '°') },
  ...(!props.live ? [{ label: '线速度', value: reading(props.speed, 2, 'm/s') }] : []),
])
</script>

<template>
  <section class="panel chassis-panel" :aria-label="live ? 'M20 实机位姿' : '模拟底盘姿态'">
    <div class="chassis-title">
      <h2><Radio :size="17" :stroke-width="1.8" aria-hidden="true" />{{ live ? 'M20 实机位姿' : '底盘姿态' }}</h2>
      <span>{{ live ? (pose?.frame || '/ODOM') : (connected ? '模拟遥测' : '待连接') }}</span>
    </div>
    <dl v-if="connected" class="chassis-data">
      <div v-for="item in positions" :key="item.label"><dt>{{ item.label }}</dt><dd>{{ item.value }}</dd></div>
    </dl>
    <p v-else class="chassis-empty">{{ live ? (poseIssue || '等待 /ODOM 位姿数据') : '连接机器狗后显示遥测' }}</p>
    <PoseDiagnostics v-if="live && connected" :pose="pose" />
  </section>
</template>

<style scoped>
.chassis-panel{container-type:inline-size;padding:12px;min-width:0}
.chassis-title{display:flex;align-items:center;justify-content:space-between;gap:7px;margin-bottom:10px}
.chassis-title h2{display:flex;align-items:center;gap:7px;font-size:.88rem;white-space:nowrap;font-weight:650}
.chassis-title svg{flex:0 0 auto;color:var(--accent,#50cfeb)}
.chassis-title span{white-space:nowrap;color:var(--muted);font-size:.71rem}
.chassis-empty{display:grid;place-items:center;min-height:38px;border-top:1px solid var(--line);padding-top:5px;color:var(--muted);font-size:.72rem;text-align:center}
.chassis-data{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin:0}
.chassis-data div{display:grid;gap:4px;min-width:0;padding:6px 5px;border:1px solid var(--line,#293745);border-radius:5px;background:var(--inset,#111a23)}
.chassis-data dt{color:var(--muted);font-size:.68rem;white-space:nowrap}
.chassis-data dd{margin:0;color:var(--text,#dce6ef);font:560 .72rem var(--mono,monospace);white-space:nowrap;font-variant-numeric:tabular-nums}
@container (max-width: 178px){.chassis-data{grid-template-columns:repeat(2,minmax(0,1fr))}.chassis-title h2{font-size:.8rem;gap:5px}.chassis-title svg{width:14px}}
</style>
