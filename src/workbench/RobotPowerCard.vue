<script setup>
import { BatteryMedium } from 'lucide-vue-next'

defineProps({ connected: Boolean })
const batteryPercent = 86
const batteryVoltage = 49.2
</script>

<template>
  <section class="panel power-panel" aria-label="电源状态">
    <div class="power-title"><h2><BatteryMedium :size="18" :stroke-width="1.8" aria-hidden="true" />电源状态</h2><span>{{ connected ? '模拟遥测' : '待连接' }}</span></div>
    <dl class="power-values">
      <div><dt>剩余电量</dt><dd>{{ connected ? batteryPercent + '%' : '—' }}</dd></div>
      <div><dt>电池电压</dt><dd>{{ connected ? batteryVoltage.toFixed(1) + ' V' : '—' }}</dd></div>
    </dl>
    <progress v-if="connected" class="power-meter" :value="batteryPercent" max="100" aria-label="模拟剩余电量" />
    <div v-else class="power-meter power-placeholder" aria-hidden="true"></div>
  </section>
</template>

<style scoped>
.power-panel{--power-track:color-mix(in srgb,var(--line,#2b3745) 75%,var(--inset,#111a23));padding:13px;min-width:0}
.power-title{display:flex;justify-content:space-between;align-items:center;gap:7px;margin-bottom:10px}
.power-title h2{display:flex;align-items:center;gap:6px;font-size:.88rem;white-space:nowrap;font-weight:650}
.power-title h2 svg{color:var(--accent,#50cfeb)}
.power-title span{color:var(--muted);font-size:.71rem;white-space:nowrap}
.power-values{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:0 0 10px}
.power-values div{display:grid;gap:6px;min-width:0}
.power-values div+div{border-left:1px solid var(--line,#2b3744);padding-left:10px}
.power-values dt{color:var(--muted);font-size:.73rem;white-space:nowrap}
.power-values dd{margin:0;color:var(--text);font:640 .98rem var(--mono,monospace);white-space:nowrap;font-variant-numeric:tabular-nums}
.power-meter{display:block;width:100%;height:6px;border:0;border-radius:5px;background:var(--power-track);overflow:hidden;appearance:none}
.power-meter::-webkit-progress-bar{background:var(--power-track);border-radius:5px}
.power-meter::-webkit-progress-value{background:var(--accent,#50cfeb);border-radius:5px}
.power-meter::-moz-progress-bar{background:var(--accent,#50cfeb);border-radius:5px}
</style>
