<script setup lang="ts">
import { computed, inject, onBeforeUnmount, watch } from 'vue'
import { Bot } from 'lucide-vue-next'
import { consoleKey } from '../m20-console/store'
import { telemetryIssue } from '../m20-console/deviceDiagnostics'
import type { Robot } from '../m20-console/types'
import RobotPoseCard from './RobotPoseCard.vue'
import type { WorkbenchOdometry } from './useWorkbenchOdometry'

defineProps<{ odometry: WorkbenchOdometry | null; poseIssue?: string }>()
const emit = defineEmits<{ telemetry: [robot: Robot | null] }>()

const store = inject(consoleKey)!
const status = store.robot
onBeforeUnmount(() => emit('telemetry', null))
const readingIssue = computed(() => telemetryIssue(store, store.now))
const onlineRobot = computed(() => readingIssue.value ? null : status.data)
watch(onlineRobot, robot => emit('telemetry', robot), { immediate: true })

const connection = computed(() => {
  if (status.loading || store.health.loading) return '读取中'
  return readingIssue.value ? '状态待核对' : '在线'
})

const battery = computed(() => {
  const percent = onlineRobot.value?.batteryPercent
  return typeof percent === 'number' && percent >= 0 && percent <= 100 ? `${percent}%` : '—'
})
const chargingStates = ['未充电', '进桩中', '充电中', '退桩中', '充电异常', '在桩未充电']
const charging = computed(() => onlineRobot.value ? chargingStates[onlineRobot.value.chargeState] ?? '状态未知' : '—')
</script>

<template>
  <section class="panel live-robot" aria-label="M20 实机状态">
    <div class="live-heading">
      <h2><Bot :size="18" aria-hidden="true" />M20 实机状态</h2>
      <span class="live-connection" role="status" :title="readingIssue || undefined">
        <span class="light" :class="{ online: onlineRobot }" aria-hidden="true"></span>{{ connection }}
      </span>
    </div>
    <p v-if="readingIssue" class="live-warning" role="status">{{ readingIssue }}</p>
    <dl class="live-values">
      <div><dt>电量</dt><dd>{{ battery }}</dd></div>
      <div><dt>定位</dt><dd :title="onlineRobot?.errorCode">{{ onlineRobot ? (onlineRobot.localizationReady ? '就绪' : '未就绪') : '—' }}</dd></div>
      <div><dt>导航</dt><dd>{{ onlineRobot ? (onlineRobot.navigationReady ? '就绪' : '未就绪') : '—' }}</dd></div>
      <div><dt>充电</dt><dd>{{ charging }}</dd></div>
    </dl>
  </section>
  <RobotPoseCard live :pose-issue="poseIssue" :connected="Boolean(odometry)" :pose="odometry" />
</template>

<style scoped>
.live-robot { padding: 12px; }
.live-heading, .live-heading h2, .live-connection { display: flex; align-items: center; gap: 6px; }
.live-heading { justify-content: space-between; flex-wrap: wrap; }
.live-heading h2 { font-size: .88rem; font-weight: 650; }
.live-heading h2 svg { color: var(--accent); }
.live-connection { color: var(--muted); font-size: .74rem; }
.live-warning { margin: 6px 0; font-size: .76rem; overflow-wrap: anywhere; }
.live-values { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin: 10px 0 0; }
.live-values dt { color: var(--muted); font-size: .73rem; }
.live-values dd { margin: 4px 0 0; font-size: .88rem; font-weight: 650; }
</style>
