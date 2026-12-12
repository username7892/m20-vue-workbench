<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref } from 'vue'
import { consoleKey, type createConsoleStore } from './store'
import { formatRfidTime } from './rfidFeedback'

type Scan = ReturnType<ReturnType<typeof createConsoleStore>['scanStatus']>
const props = defineProps<{ now: number; scan: Scan }>()
const store = inject(consoleKey)!
const connection = store.rfidConnection
const feedback = store.settingsFeedback.scan
const pendingReview = computed(() => store.settingsOperation.kind === 'scan' && store.settingsOperation.uncertain)
const releasing = ref(false)
const releaseError = ref('')
let disposed = false
onBeforeUnmount(() => { disposed = true })

const online = computed(() => {
  if (connection.stale || connection.error || props.now - connection.updatedAt >= 15000 ||
    typeof connection.data?.online !== 'boolean') return null
  return connection.data.online
})
const blocked = computed(() => {
  void props.now
  return store.settingsBlock('scan')
})
const releasable = computed(() => {
  void props.now
  return store.canReleaseUncertainScan()
})
function send() {
  if (releasing.value || store.scanChecking || store.settingsBlock('scan')) return
  releaseError.value = ''
  void store.writeSettings('scan')
}
function check() {
  if (releasing.value || store.scanChecking) return
  releaseError.value = ''
  void store.checkScan()
}
async function release() {
  if (releasing.value || !store.canReleaseUncertainScan()) return
  const { version, requestId } = store.settingsOperation
  const scanId = store.scanStatus().requestId
  const stillValid = () => !disposed && version === store.settingsOperation.version &&
    requestId === store.settingsOperation.requestId && scanId === store.scanStatus().requestId &&
    store.canReleaseUncertainScan()
  if (!window.confirm('已在设备侧确认当前没有运行中的扫描？解除仅清除本地等待，不代表读卡成功，也不会重发。')) return
  releasing.value = true
  releaseError.value = ''
  try {
    if (stillValid()) await store.refreshFresh()
    if (!stillValid() || !store.releaseUncertainScan(true)) releaseError.value = '未解除等待，请重新核对当前扫描任务。'
  } catch {
    releaseError.value = '无法确认当前任务，已保留等待。'
  } finally { releasing.value = false }
}
</script>

<template>
  <section class="scanner" aria-label="手持机和扫描任务">
    <div class="scanner-head">
      <div>
        <strong :class="{ online: online === true }">{{ online === null ? '手持机连接未知' : online ? '手持机在线' : '手持机离线' }}</strong>
        <span>最近心跳 {{ formatRfidTime(connection.data?.lastSeenAt) }}</span>
      </div>
      <button class="primary" data-testid="rfid-scan" type="button" :disabled="!!blocked || store.scanChecking || releasing" @click="send">下发一次读卡</button>
    </div>
    <div class="progress" role="status"><span>扫描进度</span> {{ scan.text }}</div>
    <div v-if="scan.job" class="job">
      <span>任务 {{ scan.job.id }}</span><span>设备 {{ scan.job.deviceId }}</span>
      <span>到期 {{ formatRfidTime(scan.job.expiresAt) }}</span>
    </div>
    <p v-if="pendingReview" class="reason">请求 {{ scan.requestId }} · {{ store.settingsOperation.error }}</p>
    <p v-else-if="blocked && blocked !== scan.text && blocked !== feedback.error && !store.settingsOperation.pending" class="reason">{{ blocked }}</p>
    <p v-if="feedback.error" role="alert">{{ feedback.error }}</p>
    <p v-else-if="feedback.message && feedback.message !== scan.text && !scan.waiting" role="status">{{ feedback.message }}</p>
    <div v-if="scan.needsReview || releasable" class="actions">
      <button type="button" data-testid="scan-check" :disabled="store.scanChecking || releasing" @click="check">{{ store.scanChecking ? '核对中…' : '核对扫描任务（只读）' }}</button>
      <button v-if="releasable" type="button" data-testid="scan-release" :disabled="releasing" @click="release">{{ releasing ? '复核中…' : '已在设备侧核对，解除等待' }}</button>
    </div>
    <p v-if="releaseError" role="alert">{{ releaseError }}</p>
  </section>
</template>

<style scoped>
.scanner { padding: 14px 18px; background: var(--ui-surface); border: 1px solid var(--ui-line); border-radius: var(--ui-radius, 10px); color: var(--ui-text); line-height: 1.55; font-size: 14px; overflow-wrap: anywhere; }
.scanner-head, .scanner-head div, .job, .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px; }
.scanner-head { justify-content: space-between; margin-bottom: 6px; }
strong { display: inline-flex; align-items: center; gap: 8px; font-size: 16px; }
strong::before { content: ''; background: var(--ui-warning); width: 9px; height: 9px; border-radius: 50%; }
strong.online::before { background: var(--ui-accent); }
span { color: var(--ui-muted); font-size: 13px; }
.progress span { margin-right: 10px; }
p, .job, .actions { margin: 6px 0 0; }
.reason { color: var(--ui-warning); }
[role="alert"] { color: var(--ui-danger); }
button { min-height: 44px; padding: 8px 16px; font: inherit; cursor: pointer; }
button:disabled { cursor: not-allowed; }
@media (max-width: 600px) {
  .scanner { padding: 12px; }
  .scanner-head div { align-items: start; flex-direction: column; gap: 2px; }
  button { width: 100%; }
}
</style>
