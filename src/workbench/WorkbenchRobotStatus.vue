<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, watch } from 'vue'
import { Bot } from 'lucide-vue-next'
import { request } from '../m20-console/api'
import { createPoller, createResource } from '../m20-console/polling'
import type { Robot } from '../m20-console/types'
import RobotPoseCard from './RobotPoseCard.vue'
import type { WorkbenchOdometry } from './useWorkbenchOdometry'

defineProps<{ odometry: WorkbenchOdometry | null }>()
const emit = defineEmits<{ telemetry: [robot: Robot | null] }>()

const status = reactive(createResource<Robot>())
const controller = new AbortController()
const poller = createPoller(async () => {
  try {
    const robot = await request<Robot>('/api/robot/status', { signal: controller.signal }, 5000)
    if (!controller.signal.aborted) status.accept(robot)
  } catch (error) {
    if (!controller.signal.aborted) status.fail(error)
  }
}, 3000)

onMounted(poller.start)
onBeforeUnmount(() => {
  poller.stop()
  controller.abort()
  emit('telemetry', null)
})

const onlineRobot = computed(() => {
  const robot = status.data
  return !status.stale && robot?.reachable && !robot.stale ? robot : null
})
watch(onlineRobot, robot => emit('telemetry', robot), { immediate: true })

const connection = computed(() => {
  if (status.loading) return '读取中'
  if (status.error || !status.data) return '状态不可用'
  if (status.data.stale) return '状态过期'
  return status.data.reachable ? '在线' : '离线'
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
      <span class="live-connection" role="status" :title="status.error || undefined">
        <span class="light" :class="{ online: onlineRobot }" aria-hidden="true"></span>{{ connection }}
      </span>
    </div>
    <dl class="live-values">
      <div><dt>电量</dt><dd>{{ battery }}</dd></div>
      <div><dt>定位</dt><dd :title="onlineRobot?.errorCode">{{ onlineRobot ? (onlineRobot.localizationReady ? '就绪' : '未就绪') : '—' }}</dd></div>
      <div><dt>导航</dt><dd>{{ onlineRobot ? (onlineRobot.navigationReady ? '就绪' : '未就绪') : '—' }}</dd></div>
      <div><dt>充电</dt><dd>{{ charging }}</dd></div>
    </dl>
  </section>
  <RobotPoseCard live :connected="Boolean(odometry)" :pose="odometry" />
</template>

<style scoped>
.live-robot { padding: 12px; }
.live-heading, .live-heading h2, .live-connection { display: flex; align-items: center; gap: 6px; }
.live-heading { justify-content: space-between; flex-wrap: wrap; }
.live-heading h2 { font-size: .88rem; font-weight: 650; }
.live-heading h2 svg { color: var(--accent); }
.live-connection { color: var(--muted); font-size: .74rem; }
.live-values { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin: 10px 0 0; }
.live-values dt { color: var(--muted); font-size: .73rem; }
.live-values dd { margin: 4px 0 0; font-size: .88rem; font-weight: 650; }
</style>
