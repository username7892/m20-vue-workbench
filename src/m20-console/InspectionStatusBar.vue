<script setup lang="ts">
import { computed, inject } from 'vue'
import { consoleKey } from './store'
import type { Rfid } from './types'
import {rfidConnectionText,rfidTimingText} from './rfidFeedback'
import {latestRfidTags} from './rfidLatest'

const store = inject(consoleKey)!
function displayTime(value?: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return '未提供'
  return new Date(value).toLocaleTimeString('zh-CN', { hour12:false })
}
const helmet = computed(() => {
  const resource = store.detections, data = resource.data
  if (!data) return {text:'检测未就绪 · 等待数据',tone:'unknown'}
  if (resource.stale || resource.error) return {text:'检测数据过期 · 无法判断',tone:'unknown'}
  if (data.enabled !== true || data.yoloEnabled === false) return {text:'检测未启用 · 无法判断',tone:'unknown'}
  const ttl = data.ttlSeconds
  const updated = Date.parse(data.updatedAt || '')
  if (!ttl || ttl <= 0 || !Number.isFinite(updated)) return {text:'检测状态未知 · 缺少有效时效信息',tone:'unknown'}
  if (store.now - updated >= ttl * 1000) return {text:'检测数据过期 · 无法判断',tone:'unknown'}
  const items = data.items?.filter(item => Number.isFinite(Date.parse(item.receivedAt)) && store.now - Date.parse(item.receivedAt) < ttl * 1000) || []
  const inactive = items.some(item => data.cameraArmed?.[item.camera] === false || data.detectorReady?.[item.camera] === false || data.stoppedCameras?.includes(item.camera))
  if (inactive) return {text:'检测源未就绪 · 保留记录不代表当前检测',tone:'unknown'}
  const noHelmet = items.filter(item => item.safetyStatus === 'NO_HELMET')
  if (noHelmet.length) return {text:`未戴安全帽 · ${noHelmet.length} 个目标${data.localizationReady === false ? ' · 定位未就绪' : ''}`,tone:'danger'}
  if (data.localizationReady !== true) return {text:'定位未就绪 · 无法完整判断',tone:'unknown'}
  if (!items.length) return {text:'暂无有效检测目标 · 不代表安全通过',tone:'unknown'}
  if (items.some(item => item.safetyStatus !== 'HELMET')) return {text:'戴帽状态未知 · 需人工核查',tone:'unknown'}
  return {text:`当前目标已戴帽 · ${items.length} 个（非全场安全结论）`,tone:'info'}
})
function tagText(tag: Rfid) {
  if (tag.matchStatus === 'REGISTERED' && tag.person?.active && tag.person.name) return `已登记 · ${tag.person.name} · ${tag.epc}`
  if (tag.matchStatus === 'UNREGISTERED') return `未登记 · ${tag.epc || '标签编号未知'}`
  return `登记状态未知 · ${tag.epc || '标签编号未知'}`
}
const rfid = computed(() => {
  const resource = store.rfid, data = resource.data
  if (!data) return {text:'未就绪 · 等待读数',tone:'unknown',tags:[]}
  if (resource.stale || resource.error) return {text:'数据过期 · 连接状态未知',tone:'unknown',tags:[]}
  if (data.status === 'WAITING' && !data.receivedAt) return {text:'等待读取 · 暂无 E0F 标签结果',tone:'unknown',tags:[]}
  const state = data.online ? '最新读取' : store.rfidConnection.data?.online&&!store.rfidConnection.stale ? '手持机在线 · 读数已过期' : '手持机离线 · 读数已过期'
  if (data.status === 'ERROR') return {text:`${state} · 读取异常`,tone:'danger',tags:[]}
  const tags = latestRfidTags(data)
  if (tags.length > 1) return {text:`${state} · 多标签 · ${tags.length}`,tone:data.online?'warning':'unknown',tags}
  if (tags.length === 1) {
    const tag = tags[0]!
    return {text:`${state} · ${tagText(tag)}`,tone:!data.online?'unknown':tag.matchStatus === 'UNREGISTERED' ? 'warning' : 'info',tags:[]}
  }
  if (data.status === 'SCANNING') return {text:'在线 · 正在读取（尚无结果）',tone:'unknown',tags:[]}
  if (['WAITING','NO_TAG_DETECTED','TAG_FOUND','MULTIPLE_TAGS'].includes(data.status)) return {text:`${state} · 未读到 E0F 结尾标签`,tone:'unknown',tags:[]}
  return {text:'在线 · 读数状态未知',tone:'unknown',tags:[]}
})
</script>

<template>
  <footer class="inspection-status-bar" aria-label="常驻巡检状态">
    <section class="inspection-current" data-testid="helmet-current" :data-tone="helmet.tone" aria-live="polite">
      <span class="status-label">安全帽检测</span><strong>{{ helmet.text }}</strong>
    </section>
    <section class="inspection-alert" data-testid="helmet-alert" :data-tone="store.helmetAlert && !store.helmetAlert.acknowledged ? 'danger' : 'unknown'" aria-live="polite">
      <span class="status-label">最近未戴帽告警</span>
      <template v-if="store.helmetAlert">
        <strong>{{ store.helmetAlert.acknowledged ? '已确认（仅已读）' : '待确认' }}</strong>
        <span>来源 {{ store.helmetAlert.item.camera }} · <time :datetime="store.helmetAlert.item.observedAt" :title="store.helmetAlert.item.observedAt">{{ displayTime(store.helmetAlert.item.observedAt) }}</time></span>
        <button v-if="!store.helmetAlert.acknowledged" type="button" data-testid="helmet-ack" @click="store.acknowledgeHelmetAlert()">确认已读</button>
      </template>
      <span v-else>本会话暂无告警记录 · 不代表安全通过</span>
    </section>
    <section class="inspection-rfid" data-testid="rfid-current" :data-tone="rfid.tone" aria-live="polite">
      <span class="status-label">RFID 独立读数 · 仅最新批次 · E0F</span><strong>{{ rfid.text }}</strong>
      <span v-for="(tag,index) in rfid.tags" :key="tag.epc || index">{{ tagText(tag) }}</span>
      <span data-testid="rfid-connection">{{ rfidConnectionText(store.rfidConnection.stale ? null : store.rfidConnection.data) }}</span>
      <span v-if="store.rfid.data && !store.rfid.stale">来源 {{ store.rfid.data.deviceId || store.rfidConnection.data?.deviceId || '未知设备' }} · {{ rfidTimingText(store.rfid.data) }}</span>
      <small>标签登记不代表画面人物身份</small>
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
</style>
