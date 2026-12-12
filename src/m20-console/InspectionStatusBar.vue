<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { consoleKey } from './store'
import { rfidConnectionText, rfidTimingText } from './rfidFeedback'
import { evaluateDetections } from './detectionStatus'
import { deviceTimeText } from './deviceTime'
import { rfidDiagnostics } from './rfidDiagnostics'

const props = defineProps<{ section?: string; now?: number; compact?: boolean; alertsOnly?: boolean; settingsSection?: 'rfid' | 'settings' }>()
defineEmits<{ results: [] }>()
const expanded = ref(false)
const brief = computed(() => props.compact && !expanded.value)
const alertsOnly = computed(() => props.alertsOnly && brief.value)
watch([() => props.section, () => props.compact, () => props.alertsOnly, () => props.settingsSection], () => { expanded.value = false })
const store = inject(consoleKey)!
const review = computed(() => ['records', 'alerts', 'robots'].includes(props.section ?? ''))
const now = computed(() => props.now ?? store.now)
const helmet = computed(() => evaluateDetections(store.detections, now.value))
const card = computed(() => rfidDiagnostics(store.rfid, store.rfidConnection, now.value))
const previousNote = computed(() => {
  const alert = store.helmetAlert
  if (!alert || helmet.value.currentKeys.has(alert.key)) return ''
  return alert.expiresAt !== null && now.value >= alert.expiresAt
    ? '上次上报已过期，仅供核对' : '上次上报，仅供核对'
})
const showAlert = computed(() => {
  if (!alertsOnly.value) return true
  const alert = store.helmetAlert
  return !!alert && (!review.value || !alert.acknowledged || helmet.value.tone === 'danger')
})
const connectionText = computed(() => rfidConnectionText(
  store.rfidConnection.stale ? null : store.rfidConnection.data, true,
))
const timingWarning = computed(() => {
  const reading = store.rfid.data
  if (store.rfid.stale || !reading?.receivedAt || !reading.observedAt) return false
  return Math.abs(Date.parse(reading.receivedAt) - Date.parse(reading.observedAt)) > 120000
})
const anonymousIssue = computed(() => {
  const reading = store.rfid
  if (reading.error || reading.data?.status === 'ERROR') return '读卡反馈异常'
  if (reading.stale && !reading.loading) return '读卡数据待核对'
  if (timingWarning.value || reading.data?.skew) return '设备时间偏差或上传延迟'
  if (reading.data?.incomplete) return '标签明细待核对'
  return ''
})
const rfid = computed(() => {
  const resource = store.rfid, data = resource.data
  if (!data) return {text:'未就绪 · 等待读数',tone:'unknown'}
  if (resource.stale || resource.error) return {text:'数据过期 · 连接状态未知',tone:'unknown'}
  if (data.status === 'WAITING' && !data.receivedAt) return {text:'等待读取 · 暂无 E0F 标签结果',tone:'unknown'}
  const state = data.online ? '最新读取' : brief.value ? '读数已过期'
    : store.rfidConnection.data?.online&&!store.rfidConnection.stale ? '手持机在线 · 读数已过期' : '手持机离线 · 读数已过期'
  if (data.status === 'ERROR') return {text:`${state} · 读取异常`,tone:'danger'}
  const { latestCount, latestStatus } = data
  if (latestCount > 1 || data.status === 'MULTIPLE_TAGS' && brief.value) {
    const count = latestCount > 1 ? `多标签 · ${latestCount}` : '多标签'
    const text = [data.online ? '' : '读数已过期', count, latestStatus].filter(Boolean).join(' · ')
    return { text, tone: data.online ? 'warning' : 'unknown' }
  }
  if (latestCount === 1) {
    const text = brief.value && data.online ? latestStatus : `${state} · ${latestStatus}`
    return {text, tone:!data.online ? 'unknown' : latestStatus === '未登记' ? 'warning' : 'info'}
  }
  if (data.status === 'SCANNING') return {text:brief.value ? '正在读取（尚无结果）' : '在线 · 正在读取（尚无结果）',tone:'unknown'}
  if (['WAITING','NO_TAG_DETECTED','TAG_FOUND','MULTIPLE_TAGS'].includes(data.status)) return {text:`${state} · 未读到 E0F 结尾标签`,tone:'unknown'}
  return {text:brief.value ? '读数状态未知' : '在线 · 读数状态未知',tone:'unknown'}
})
</script>

<template>
  <footer class="inspection-status-bar" :class="{ compact, 'review-status': review, 'alerts-only': alertsOnly }" :aria-label="compact ? '实时状态' : '常驻巡检状态'">
    <div v-if="compact" class="status-heading">
      <strong>实时状态<span v-if="section === 'alerts'">不受查询日期影响</span></strong>
      <button type="button" data-testid="status-details" :aria-expanded="expanded" @click="expanded = !expanded">
        {{ expanded ? '收起明细' : '展开明细' }}
      </button>
    </div>
    <section v-if="!alertsOnly || (review ? !!helmet.summary : helmet.tone === 'danger')"
      class="inspection-current" data-testid="helmet-current" :data-tone="helmet.tone" aria-live="polite">
      <span v-if="!review || !alertsOnly" class="status-label">安全帽检测</span>
      <strong>{{ alertsOnly ? helmet.summary : helmet.text }}</strong>
      <template v-if="review && !brief">
        <span v-if="store.detections.data && !store.detections.stale" aria-live="off">状态更新 {{ deviceTimeText(store.detections.data.updatedAt, now) }}</span>
        <small>仅含有效检测目标，不代表现场安全</small>
      </template>
    </section>
    <section v-if="showAlert"
      class="inspection-alert" data-testid="helmet-alert" :data-tone="store.helmetAlert && !store.helmetAlert.acknowledged ? 'danger' : 'unknown'" aria-live="polite">
      <span class="status-label">{{ review ? '最近未戴帽提示' : '最近未戴帽告警' }}</span>
      <!-- Capture exactly the rendered report, even if a poll replaces it during activation. -->
      <template v-for="alert in store.helmetAlert ? [store.helmetAlert] : []" :key="alert.key">
        <strong>{{ alert.acknowledged ? '已确认（仅已读）' : '待确认' }}</strong>
        <span>{{ alert.source }} · 服务端接收 <time>{{ deviceTimeText(alert.item.receivedAt, now) }}</time></span>
        <span v-if="!brief && review">设备观测 {{ deviceTimeText(alert.item.observedAt, now) }}</span>
        <span v-if="alert.simultaneous > 1">同时间 {{ alert.simultaneous }} 条，展示 1 条</span>
        <span v-if="previousNote">{{ previousNote }}</span>
        <button v-if="!alert.acknowledged" type="button" data-testid="helmet-ack"
          title="仅标记本次会话中展示的这条提示" @click="store.acknowledgeHelmetAlert(alert.key)">确认已读</button>
        <small v-if="review && !brief">仅本次会话已读，确认仅适用于此条提示</small>
      </template>
      <span v-if="!store.helmetAlert">{{ brief ? '本会话暂无告警记录' : '本会话暂无告警记录 · 不代表安全通过' }}</span>
    </section>
    <section v-if="review && (!alertsOnly || card.brief)" class="inspection-rfid" data-testid="rfid-current"
      :data-tone="card.error ? 'danger' : card.warning ? 'warning' : 'info'" aria-live="polite">
      <span class="status-label">RFID</span>
      <strong>{{ alertsOnly ? card.brief : card.latest }}</strong>
      <template v-if="!alertsOnly">
        <span data-testid="rfid-connection">{{ card.connection }}</span>
        <span v-if="card.timing" aria-live="off">{{ card.timing }}</span>
        <small>标签登记不代表画面人物身份</small>
      </template>
    </section>
    <section v-if="(settingsSection === 'rfid' && anonymousIssue) || (settingsSection === 'settings' && !alertsOnly)"
      class="inspection-rfid" data-testid="rfid-current" :data-tone="anonymousIssue ? 'warning' : 'unknown'" aria-live="polite">
      <span class="status-label">RFID</span>
      <strong>{{ anonymousIssue || connectionText }}</strong>
      <button v-if="settingsSection === 'rfid'" type="button" class="show-results" @click="$emit('results')">查看读卡结果</button>
    </section>
    <section v-else-if="!review && !settingsSection && (!alertsOnly || rfid.tone === 'danger' || rfid.tone === 'warning' || timingWarning)"
      class="inspection-rfid" data-testid="rfid-current" :data-tone="rfid.tone" aria-live="polite">
      <span class="status-label">{{ brief ? 'RFID 最新批次 · E0F' : 'RFID 独立读数 · 仅最新批次 · E0F' }}</span><strong>{{ rfid.text }}</strong>
      <span data-testid="rfid-connection">{{ connectionText }}</span>
      <template v-if="!brief">
        <span v-if="store.rfid.data && !store.rfid.stale">{{ rfidTimingText(store.rfid.data) }}</span>
        <small>标签登记不代表画面人物身份</small>
      </template>
      <span v-else-if="timingWarning">设备时间偏差或上传延迟，请核对时钟</span>
    </section>
  </footer>
</template>

<style scoped>
.inspection-status-bar{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr) minmax(0,1fr);gap:1px;background:#344454;border-top:1px solid #435466;flex-shrink:0;color:#edf3fa;font-size:13px;line-height:1.5}
.inspection-status-bar section{display:flex;flex-wrap:wrap;align-content:center;align-items:center;gap:4px 10px;padding:10px 16px;background:#162333;min-width:0;overflow-wrap:anywhere}
.status-label{flex-basis:100%;font-size:11px;font-weight:700;letter-spacing:.08em;color:#acbacb}
.inspection-status-bar strong{font-size:14px}.inspection-status-bar small{flex-basis:100%;color:#acbacb;font-size:11px}
.inspection-status-bar [data-tone="danger"]{background:#42232a}.inspection-status-bar [data-tone="danger"] strong{color:#ffb1a8}.inspection-status-bar [data-tone="warning"] strong{color:#ffdc97}
.inspection-status-bar button{background:#67323b;border:1px solid #dc8f91;border-radius:4px;padding:5px 10px;color:#fff;font:inherit;cursor:pointer}.inspection-status-bar button:focus-visible{outline:2px solid #fff;outline-offset:3px}
@media(max-width:900px){.inspection-status-bar{grid-template-columns:1fr 1fr}.inspection-alert{grid-column:1/-1;grid-row:2}.inspection-status-bar section{padding:8px 12px}}
@media(max-width:520px){.inspection-status-bar{grid-template-columns:1fr}.inspection-alert{grid-column:auto;grid-row:auto}}
.inspection-status-bar.compact {
  min-height: 0;
  grid-template-columns: auto minmax(0, 1fr) minmax(0, 1.3fr) minmax(0, 1.2fr);
}
.compact .status-heading, .compact section {
  display: flex; flex-wrap: wrap; align-items: center; align-content: center;
  gap: 3px 8px; padding: 7px 12px; font-size: 12px;
}
.compact .status-heading { background: var(--ui-surface); }
.inspection-status-bar.compact .status-heading button {
  color: var(--ui-accent); border-color: var(--ui-line); background: var(--ui-raised);
}
.inspection-status-bar.compact .status-heading button:hover { background: var(--ui-selected); }
.compact button:focus-visible { outline-color: var(--ui-accent); }
.compact strong { font-size: 13px; }
.compact .inspection-rfid { max-height: max(150px, 22dvh); overflow: auto; align-content: safe center; }
.inspection-status-bar.compact.alerts-only { display: flex; flex-wrap: wrap; background: var(--ui-surface); }
.alerts-only .status-heading { padding-block: 5px; }
.alerts-only section { flex: 1 1 230px; }
.alerts-only .inspection-alert { flex-basis: 320px; }
.inspection-status-bar.compact .show-results { color: var(--ui-accent); background: var(--ui-raised); border-color: var(--ui-line); }
@media(max-width: 1040px) {
  .inspection-status-bar.compact { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .compact .inspection-alert { grid-column: auto; grid-row: auto; }
  .compact .status-heading, .compact section { padding: 5px 10px; }
  .compact .status-label { flex-basis: auto; }
}
@media(max-width: 640px) {
  .inspection-status-bar.compact { grid-template-columns: minmax(0, 1fr); }
  .compact .status-heading { justify-content: space-between; }
  .alerts-only .status-heading { width: 100%; }
}

.review-status .status-heading strong span { color:var(--ui-muted); font-weight:400; }
.review-status .status-heading strong { font-size:12px; }
.review-status .inspection-alert time { white-space:nowrap; }
.review-status .inspection-rfid { max-height:none; overflow:visible; }
.review-status.alerts-only section { padding-block:4px; }
.review-status.alerts-only .status-label { flex-basis:auto; }
.review-status.alerts-only .inspection-current strong { text-wrap:pretty; }
.review-status.alerts-only .inspection-alert { flex-basis:380px; }
.review-status.alerts-only .inspection-alert button { margin-left:auto; }
@media(max-width:640px) {
  .review-status.alerts-only .inspection-alert { display:grid; grid-template-columns:auto 1fr auto; }
  .review-status.alerts-only .inspection-alert button { grid-row:1/3; grid-column:3; }
  .review-status.alerts-only .inspection-alert span:not(.status-label) { grid-column:1/3; }
  .review-status.alerts-only .inspection-alert span time { white-space:normal; }
  .review-status .status-heading { gap:3px; }
}
</style>
