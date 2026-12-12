<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { consoleKey } from './store'
const store = inject(consoleKey)!
const stop = store.stopState
const expanded = ref(!!stop.error)
const blocked = computed(() => store.health.data?.controlEnabled === false ? '后端控制开关未开启，停止请求不可用' : '')
watch(() => [stop.error, stop.message], () => { expanded.value = true })
</script>

<template>
  <div class="quick-stop">
    <button type="button" class="quick-stop-button" :disabled="stop.pending || !!blocked"
      :title="blocked || '下发软件停止请求，不能替代现场急停'" @click="store.softStop()">
      {{ stop.pending ? '停止请求中…' : '■ 软件停止' }}
    </button>
    <button v-if="stop.error || stop.message || blocked" type="button" class="stop-detail"
      :class="{ warning: stop.error || blocked }" :aria-expanded="expanded" aria-label="查看软件停止反馈" @click="expanded = !expanded">
      {{ stop.error || blocked ? '!' : 'i' }}
    </button>
    <div v-if="expanded && (stop.error || stop.message || blocked)" class="stop-feedback"
      :class="{ 'has-error': stop.error || blocked }" :role="stop.error || blocked ? 'alert' : 'status'">
      <span>{{ stop.error || blocked || stop.message }}</span>
      <small v-if="stop.lastRequest">请求编号 {{ stop.lastRequest }}</small>
      <button type="button" @click="expanded = false">收起</button>
    </div>
  </div>
</template>

<style scoped>
.quick-stop { position:relative; flex-shrink:0; display:flex; gap:4px; align-items:center }
.quick-stop-button { min-height:40px; background:#852937; border:1px solid #c27a7f; color:#fff; font-weight:700; padding:6px 12px; border-radius:6px; white-space:nowrap }
.quick-stop-button:hover:not(:disabled) { background:#a73343 }
.quick-stop-button:disabled { opacity:.65; cursor:not-allowed }
.stop-detail { width:24px; height:28px; padding:0; background:transparent; color:inherit; border:1px solid currentColor; border-radius:4px }
.stop-detail.warning { background:#71353c; color:#ffe3e4; font-weight:bold }
.stop-feedback { position:absolute; right:0; top:calc(100% + 4px); width:min(340px,calc(100vw - 32px)); white-space:normal; padding:14px; border:1px solid #43818a; background:#18343b; color:#c5eff1; font-size:12px; line-height:1.6; box-shadow:0 8px 24px #0007; z-index:40 }
.stop-feedback.has-error { border-color:#a56860; background:#39272a; color:#ffd2bc }
.stop-feedback small { display:block; font-size:11px; overflow-wrap:anywhere; color:#b4c3cc; margin:6px 0 }
.stop-feedback button { background:transparent; color:inherit; padding:2px 8px; border:1px solid currentColor }
.quick-stop button:focus-visible { outline:2px solid #2fafff; outline-offset:2px }
@media(max-width:600px){.quick-stop-button{padding:6px 8px}.stop-feedback{position:fixed;right:12px;top:92px}}
</style>
