<script setup lang="ts">
import { computed, inject, onUnmounted, ref } from 'vue'
import { consoleKey } from './store'
import { legacyAvailable } from './capabilities'
import { legacyHref } from './legacy'
import DeviceDiagnostics from './DeviceDiagnostics.vue'
import GosReadings from './GosReadings.vue'
import RfidResults from './RfidResults.vue'
import RfidScanner from './RfidScanner.vue'
import SettingsForm from './SettingsForm.vue'
import SettingsReview from './SettingsReview.vue'

const props = defineProps<{ kind: 'rfid' | 'detection' | 'sensors'; now?: number }>()
const emit = defineEmits<{
  preview: []
  personnel: []
  identity: [username: string | null]
  review: [view: 'rfid' | 'm20-settings']
}>()
const store = inject(consoleKey)!
const form = ref<InstanceType<typeof SettingsForm>>()
// The read-only diagnostics share the console's display clock.
const localNow = ref(Date.now())
if (props.kind !== 'sensors') {
  const timer = window.setInterval(() => { localNow.value = Date.now() }, 1000)
  onUnmounted(() => window.clearInterval(timer))
}
const now = computed(() => props.now ?? localNow.value)
const scan = computed(() => {
  void now.value
  return store.scanStatus()
})
const awaitingResult = computed(() => {
  const op = store.settingsOperation
  return scan.value.tracking || (op.kind === 'scan' && (op.pending || op.uncertain)) ||
    ['QUEUED', 'SCANNING', 'RUNNING'].includes(scan.value.job?.state ?? '')
})
</script>

<template>
  <DeviceDiagnostics v-if="kind === 'sensors'" :now="now">
    <SettingsReview :kind="kind" :now="now" @review="emit('review', $event)" />
    <GosReadings />
  </DeviceDiagnostics>
  <div v-else class="settings-content" :class="{ 'settings-content--rfid': kind === 'rfid' }">
    <SettingsReview :kind="kind" :now="now" @review="emit('review', $event)" @locate="form?.focusReload()" />
    <template v-if="kind === 'rfid'">
      <RfidScanner :now="now" :scan="scan" />
      <RfidResults :now="now" :waiting="awaitingResult" :can-bind="!scan.waiting"
        @personnel="emit('personnel')" @identity="emit('identity', $event)" />
    </template>
    <SettingsForm ref="form" :kind="kind" :now="now" @preview="emit('preview')" />
    <div v-if="kind === 'rfid'" class="rfid-archive">
      <a v-if="legacyAvailable('/evidence-files.html')" :href="legacyHref('/evidence-files.html')" target="_blank" rel="noopener noreferrer">RFID 识别归档 ↗</a>
      <span v-else>RFID 识别归档 · 外部页面尚未验证</span>
    </div>
  </div>
</template>

<style scoped>
.settings-content { display: grid; gap: 14px; grid-template-columns: minmax(0, 1fr); max-width: 860px; margin: auto; }
.settings-content--rfid { max-width: 968px; }
.rfid-archive { color: var(--ui-muted); font-size: 13px; padding: 0 2px 5px; }
</style>
