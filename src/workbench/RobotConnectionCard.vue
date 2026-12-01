<script setup>
import { computed } from 'vue'
import { Cable, Unplug, Wifi } from 'lucide-vue-next'

const props = defineProps({
  connected: Boolean,
  robot: { type: Object, default: null },
  robots: { type: Array, default: () => [] },
})
const emit = defineEmits(['robot-change', 'toggle'])
const choices = computed(() => props.robots.length ? props.robots : props.robot ? [props.robot] : [])
const selected = computed(() => props.robot || choices.value[0])
</script>

<template>
  <section class="panel robot-link" aria-label="机器人连接">
    <div class="link-title">
      <h2><Wifi :size="17" :stroke-width="1.8" aria-hidden="true" />机器人连接</h2>
      <span class="link-status" :class="{ connected }" role="status"><i aria-hidden="true" />{{ connected ? '模拟在线' : '未连接' }}</span>
    </div>
    <label class="robot-selector">
      <span>当前机器人</span>
      <select :value="selected?.id ?? ''" :disabled="!choices.length" @change="emit('robot-change', $event.currentTarget.value)">
        <option v-if="!choices.length" value="">暂无可选设备</option>
        <option v-for="option in choices" :key="option.id" :value="option.id">{{ option.name || option.id }}</option>
      </select>
    </label>
    <dl class="link-details">
      <div><dt>通信方式</dt><dd>{{ selected?.transport || '—' }}</dd></div>
      <div><dt>命名空间</dt><dd :title="selected?.namespace">{{ selected?.namespace || '—' }}</dd></div>
    </dl>
    <button type="button" class="button link-button" :class="{ 'button-accent': !connected }" :disabled="!selected" @click="emit('toggle')">
      <component :is="connected ? Unplug : Cable" :size="15" aria-hidden="true" />{{ connected ? '断开模拟设备' : '连接模拟设备' }}
    </button>
  </section>
</template>

<style scoped>
.robot-link{container-type:inline-size;padding:12px;min-width:0}
.link-title{display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:11px}
.link-title h2{display:flex;align-items:center;gap:7px;font-size:.88rem;font-weight:650;white-space:nowrap}
.link-title h2 svg{flex:0 0 auto;color:var(--accent,#50cfeb)}
.link-status{display:flex;align-items:center;gap:4px;white-space:nowrap;color:var(--muted);font-size:.71rem}
.link-status i{width:6px;height:6px;border-radius:50%;background:currentColor}
.link-status.connected{color:var(--accent,#50cfeb)}
.robot-selector{display:grid;gap:5px;color:var(--muted);font-size:.76rem}
.robot-selector select{width:100%;min-height:33px;min-width:0;padding:4px 7px;border:1px solid var(--field-line,#344256);border-radius:5px;background:var(--field,#182435);color:var(--text);font-size:.80rem}
.link-details{display:grid;gap:5px;margin:9px 0;font-size:.74rem}
.link-details div{display:grid;grid-template-columns:4.4em minmax(0,1fr);gap:6px}
.link-details dt{color:var(--muted);white-space:nowrap}
.link-details dd{margin:0;color:var(--text,#c9d6e2);text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--mono,monospace)}
.link-button{width:100%;min-height:32px;font-size:.78rem}
@container (max-width: 170px){.link-title{gap:4px}.link-title h2{font-size:.8rem;gap:5px}.link-title h2 svg{width:14px}.link-status{font-size:.68rem}}
</style>
