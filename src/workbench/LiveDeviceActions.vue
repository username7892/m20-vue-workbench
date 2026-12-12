<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import { BatteryCharging } from 'lucide-vue-next'
import { consoleKey } from '../m20-console/store'
import { verified } from '../m20-console/capabilities'

const props = defineProps<{ routeName?: string; hasRoute: boolean; switching: boolean }>()
const emit = defineEmits<{ charge: []; navigation: [] }>()
const store = inject(consoleKey)!
const checking = ref(false)
const postureReason = computed(() => {
  if (props.switching) return '请先核对切图结果'
  if (checking.value) return '正在核对设备状态…'
  return store.postureBlock()
})
const chargeReason = computed(() => {
  if (checking.value) return '正在核对设备状态…'
  if (!verified.charge) return '当前后端未验证回桩充电'
  if (props.switching) return '请先核对切图结果'
  if (!props.hasRoute) return '请在导航中选择当前地图的有效路线'
  return store.chargeBlock()
})
const actions = [
  { id: 'STAND_UP', label: '起立', testId: 'stand-up' },
  { id: 'LIE_DOWN', label: '趴下', testId: 'lie-down' },
] as const
async function act(action: typeof actions[number]) {
  if (postureReason.value) return
  if (!window.confirm(`确认让机器人${action.label}？请确认现场通道清空、操作员在场且急停可用。`)) return
  const valid = store.beginOperation()
  checking.value = true
  try {
    await store.refreshFresh()
    if (valid() && !props.switching && !store.postureBlock()) await store.directAction(action.id, true)
  } finally {
    checking.value = false
  }
}
</script>

<template>
  <section class="live-actions" aria-label="实机设备操作">
    <h3>设备姿态</h3>
    <div class="posture-buttons">
      <button v-for="action in actions" :key="action.id" type="button" class="button"
        :data-testid="action.testId" :disabled="!!postureReason" :title="postureReason || undefined"
        @click="act(action)">{{ action.label }}</button>
    </div>
    <p role="status">{{ postureReason || '确认后发送动作请求，请观察现场反馈。' }}</p>
    <h3>回桩充电</h3>
    <p v-if="routeName">当前路线 · {{ routeName }}</p>
    <button type="button" class="button charge" :disabled="!!chargeReason" :title="chargeReason || undefined"
      @click="!chargeReason && emit('charge')"><BatteryCharging :size="16" />回桩充电</button>
    <p role="status">{{ chargeReason || '进入任务页核对桩位，确认后再启动。' }}</p>
    <button v-if="!hasRoute" type="button" class="button" @click="emit('navigation')">前往导航选择路线</button>
  </section>
</template>

<style scoped>
.live-actions { display:grid; gap:9px; font-size:.82rem; min-width:0 }
.live-actions h3 { margin:0; color:var(--text); font-size:.86rem }
.live-actions p { margin:0; line-height:1.55; color:var(--muted); overflow-wrap:anywhere }
.live-actions h3:not(:first-child) { border-top:1px solid var(--line); margin-top:3px; padding-top:12px }
.posture-buttons { display:grid; grid-template-columns:1fr 1fr; gap:8px }
.live-actions button { min-height:36px; justify-content:center }
.live-actions button:disabled { color:var(--muted); background:var(--panel); cursor:not-allowed }
</style>
