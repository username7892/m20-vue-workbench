<script setup lang="ts">
import { computed, inject, shallowRef, watchEffect } from 'vue'
import { Activity, Bot, Radio, ScanEye } from 'lucide-vue-next'
import { consoleKey } from './store'
import { deployment, legacyAvailable } from './capabilities'
import { legacyHref } from './legacy'
import { deviceTimeText, pageTimeText, receiptDelta } from './deviceTime'
import { gatewayStatus, httpCode, readingIssue, robotStatus, unconfigured } from './deviceDiagnostics'
import { evaluateDetections } from './detectionStatus'
import { rfidDiagnostics } from './rfidDiagnostics'

const props = defineProps<{ now: number }>()
const store = inject(consoleKey)!
const { deviceId: device, backendId: backend, capabilities } = deployment
const enabledCount = capabilities.filter(item => item.enabled).length
const integration = legacyAvailable('/#integration')
const advanced = legacyAvailable('/internal.html')
const gateway = computed(() => gatewayStatus(store.health, props.now))
const robot = computed(() => robotStatus(store.robot, props.now))
const detection = computed(() => evaluateDetections(store.detections, props.now))
const detectionTime = computed(() => store.detections.error || store.detections.stale ? '' :
  deviceTimeText(store.detections.data?.updatedAt, props.now))
const rfid = computed(() => rfidDiagnostics(store.rfid, store.rfidConnection, props.now))
const resources = [
  { name: '网关', resource: store.health, hint: '网关服务与接入配置' },
  { name: '机器人', resource: store.robot, hint: '设备连接与上报时间' },
  { name: '检测', resource: store.detections, hint: '检测开关、来源与有效期' },
  { name: '手持机', resource: store.rfidConnection, hint: '手持机连接与扫描任务' },
  { name: '读卡上报', resource: store.rfid, hint: '读卡结果与时间偏差' },
]
const unavailable = computed(() => resources.filter(item => unconfigured(item.resource)).map(item => item.name))
const details = computed(() => resources.map(({ name, resource, hint }) => {
  const code = httpCode(resource)
  const issue = readingIssue(resource, props.now, resource === store.detections ? Infinity : undefined)
  return {
    name, hint, time: pageTimeText(resource.updatedAt),
    result: code || issue || '已接收',
  }
}))

// Never persist past this view or carry readings between deployments, modes or access scopes.
const lastBattery = shallowRef<{ value: string; time: number; mode: string }>()
watchEffect(() => {
  const mode = gateway.value.mode
  const denied = [store.health, store.robot].some(resource => ['HTTP 401', 'HTTP 403'].includes(httpCode(resource)))
  if (!device || !backend || denied || !mode) {
    lastBattery.value = undefined
    return
  }
  if (lastBattery.value?.mode !== mode) lastBattery.value = undefined
  const { currentBattery, time } = robot.value
  if (currentBattery && time >= (lastBattery.value?.time ?? 0)) lastBattery.value = { value: currentBattery, mode, time }
})
const previous = computed(() => {
  const { previous, valid, time } = robot.value
  if (valid) return null
  if (previous && time >= (lastBattery.value?.time ?? 0)) return { value: previous, time }
  return lastBattery.value
})
</script>

<template>
  <section class="device-panel" aria-label="设备状态" data-testid="device-diagnostics">
    <header class="device-head">
      <h3>设备状态</h3>
      <span class="readonly">只读</span>
      <span>{{ device ? '部署设备标识 ' + device : '设备标识未提供' }}</span>
      <span>{{ backend ? '部署后端标识 ' + backend : '后端标识未提供' }}</span>
      <span class="timezone">各项时间均为北京时间</span>
    </header>
    <slot />
    <div v-if="unavailable.length" class="common-error" role="status" data-testid="device-unconfigured">
      <strong>M20 后端未配置</strong>
      <span>{{ unavailable.join('、') }}状态暂不可用。请核对服务接入配置。</span>
    </div>

    <div class="device-grid">
      <section class="device-group" data-testid="device-service">
        <h4><Activity aria-hidden="true" /> 设备连接</h4>
        <div class="pair">
          <strong :class="gateway.online ? 'ok' : 'attention'">{{ gateway.label }}</strong>
          <span v-if="gateway.reason && !store.health.loading && !unconfigured(store.health)">{{ gateway.reason }}</span>
          <span v-if="gateway.controlDisabled">服务未开放控制</span>
        </div>
        <div v-if="!store.health.error" class="time">服务时间 {{ gateway.time }}</div>
        <div v-if="!store.health.error && store.health.updatedAt" class="time">服务时间差 {{ receiptDelta(store.health.data?.time, store.health.updatedAt) }}</div>
        <div class="pair">
          <strong :class="robot.valid ? 'ok' : 'attention'">{{ robot.label }}</strong>
          <span v-if="robot.reason && !unconfigured(store.robot)">{{ robot.reason }}</span>
          <span v-if="robot.error" class="attention">{{ robot.error }}</span>
        </div>
      </section>
      <section class="device-group" data-testid="device-telemetry">
        <h4><Bot aria-hidden="true" /> 机器人读数</h4>
        <div v-if="!store.robot.error" class="time">{{ robot.timeLabel }} {{ robot.timeText }}</div>
        <div v-if="!store.robot.error && store.robot.updatedAt" class="time">观测时间差 {{ receiptDelta(store.robot.data?.observedAt, store.robot.updatedAt) }}</div>
        <dl v-if="robot.valid">
          <div><dt>定位</dt><dd :class="robot.location === '就绪' ? 'ok' : 'attention'">{{ robot.location }}</dd></div>
          <div><dt>导航</dt><dd :class="robot.navigation === '就绪' ? 'ok' : 'attention'">{{ robot.navigation }}</dd></div>
          <div class="battery"><dt>电量</dt><dd :class="{ attention: !robot.currentBattery }">{{ robot.battery }}</dd></div>
        </dl>
        <template v-else>
          <span>定位、导航和电量暂无有效读数</span>
          <span v-if="previous" class="attention">上次电量 {{ previous.value }} · 已过期 · {{ pageTimeText(previous.time) }}</span>
        </template>
      </section>
      <section class="device-group" data-testid="device-detection">
        <h4><ScanEye aria-hidden="true" /> 检测状态</h4>
        <div class="pair">
          <strong :class="detection.status === '已启用' ? 'ok' : 'attention'">{{ detection.status }}</strong>
          <span v-if="detectionTime" class="time">状态更新 {{ detectionTime }}</span>
        </div>
        <dl v-if="detection.cameras.some(camera => camera.text !== '无法判断')">
          <div v-for="camera in detection.cameras" :key="camera.id">
            <dt>{{ camera.label }}</dt>
            <dd :class="camera.text === '检测端就绪' ? 'ok' : 'attention'">{{ camera.text }}</dd>
          </div>
        </dl>
      </section>
      <section class="device-group" data-testid="device-rfid">
        <h4><Radio aria-hidden="true" /> RFID 读卡</h4>
        <div class="pair">
          <strong :class="rfid.online ? 'ok' : 'attention'">{{ rfid.link }}</strong>
          <span v-if="rfid.scan">{{ rfid.scan }}</span>
          <span v-else-if="!unconfigured(store.rfidConnection)">{{ rfid.scannerIssue }}</span>
          <span v-if="!rfid.scannerIssue" class="time">最近心跳 {{ rfid.heartbeat }}</span>
        </div>
        <div :class="{ attention: rfid.notice }">{{ rfid.report }}</div>
        <div v-if="rfid.registration" class="time">按上报记录统计 · {{ rfid.registration }}</div>
        <div v-if="rfid.timing" class="time" :class="{ attention: rfid.timingWarning }">{{ rfid.timing }}</div>
      </section>
    </div>

    <section class="device-tools" aria-label="版本与能力" data-testid="device-deployment">
      <div class="pair">
        <h4>版本与能力</h4>
        <span class="readonly">前端构建声明</span>
        <span>设备版本 {{ deployment.deviceVersion || '待核实' }}</span>
        <span>后端版本 {{ deployment.backendVersion || '待核实' }}</span>
      </div>
      <div v-if="deployment.missing" class="attention">{{ deployment.missing }}缺失或无效，以下入口受限。</div>
      <div v-if="deployment.unknown" class="attention">构建中有无法识别的能力名，已忽略。</div>
      <details>
        <summary>已声明且标识齐全 {{ enabledCount }} / {{ capabilities.length }} 项</summary>
        <dl class="capability-list">
          <div v-for="item in capabilities" :key="item.key">
            <dt>{{ item.name }}</dt>
            <dd :class="{ ok: item.enabled }">{{ item.enabled ? '已声明' : item.declared ? '标识待核对' : '未声明' }}</dd>
          </div>
        </dl>
      </details>
      <span class="time">版本来自构建配置。更换设备或后端后，须重新核对版本，逐项隔离验收后再声明能力。</span>
    </section>

    <section class="device-tools" aria-label="设备诊断">
      <div class="tool-links">
        <h4>设备诊断</h4>
        <span v-if="!integration && !advanced">设备接入与高级诊断入口尚未验证，暂不可打开。</span>
        <template v-else>
          <a v-if="integration" :href="legacyHref('/#integration')" target="_blank" rel="noopener noreferrer">设备接入与诊断 ↗</a>
          <span v-else>设备接入与诊断尚未验证</span>
          <a v-if="advanced" :href="legacyHref('/internal.html')" target="_blank" rel="noopener noreferrer">高级诊断工具 ↗</a>
          <span v-else>高级诊断工具尚未验证</span>
          <span>外部页面将在新标签页打开</span>
        </template>
      </div>
      <details>
        <summary>技术详情</summary>
        <p class="time">浏览器时间 {{ pageTimeText(now) }}。时间差为页面接收时间减去来源时间，包含传输延迟。负值表示来源时间在后。校时后须重新读取，原始记录保留。</p>
        <div v-for="row in details" :key="row.name" class="tech-row">
          <strong>{{ row.name }}</strong>
          <span>{{ row.result }}</span>
          <span>上次页面接收 {{ row.time }}</span>
          <span>核对{{ row.hint }}</span>
        </div>
      </details>
    </section>
  </section>
</template>

<style scoped>
.device-panel {
  display: grid;
  gap: 14px;
  max-width: 1400px;
  margin: 0 auto;
  color: var(--ui-text);
  font-size: 14px;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
  container-type: inline-size;
}
.device-head, .pair, .tool-links, .common-error, h4 {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 14px;
}
h3, h4, dl, dd { margin: 0; }
h3, h4 { color: var(--ui-text); }
h3 { font-size: 18px; }
h4 { font-size: 16px; gap: 9px; }
h4 svg { width: 18px; height: 18px; color: var(--ui-accent); }
.device-head, dt, .time, .tool-links, .tech-row { color: var(--ui-muted); font-size: 13px; }
.timezone { margin-left: auto; }
.readonly { background: var(--ui-selected); color: var(--ui-accent); padding: 1px 8px; border-radius: var(--ui-radius); }
.common-error { padding: 10px 14px; background: var(--ui-warning-bg); color: var(--ui-warning); border-left: 3px solid; }
.device-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.device-group, .device-tools {
  display: grid;
  align-content: start;
  gap: 8px;
  background: var(--ui-surface);
  border: 1px solid var(--ui-line);
  border-radius: var(--ui-radius);
  padding: 16px 18px;
  min-width: 0;
}
.device-group h4 { margin-bottom: 3px; }
dl { display: flex; flex-wrap: wrap; gap: 7px 14px; }
dl div { flex: 1 1 95px; }
dl .battery { flex-basis: 175px; }
dd { font-size: 15px; font-weight: 600; }
.ok { color: var(--ui-info); }
.attention { color: var(--ui-warning); }
.tool-links a { display: inline-flex; align-items: center; font-size: 14px; min-height: 38px; padding: 5px 10px; border-radius: var(--ui-radius); border: 1px solid var(--ui-line); }
.tool-links a:hover { background: var(--ui-selected); }
.capability-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); margin-top: 8px; }
summary { width: fit-content; color: var(--ui-accent); cursor: pointer; padding: 4px 0; }
.tech-row { display: grid; grid-template-columns: 0.55fr 0.9fr 1.5fr 1.3fr; gap: 4px 10px; padding: 8px 0; border-top: 1px solid var(--ui-line); }
@container (max-width: 790px) {
  .device-grid { grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .device-group, .device-tools { padding: 12px; }
  .tech-row { grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); }
}
@container (max-width: 500px) {
  .timezone { margin-left: 0; width: 100%; }
  .tech-row, dl { display: grid; grid-template-columns: minmax(0, 1fr); }
  dl div { display: grid; grid-template-columns: 60px minmax(0, 1fr); align-items: center; }
  .tool-links h4 { width: 100%; }
}
</style>
