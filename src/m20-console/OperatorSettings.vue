<script setup lang="ts">
import { computed, inject, onUnmounted, ref, watch } from 'vue'
import { request } from './api'
import { consoleKey } from './store'
import { legacyHref } from './legacy'
import {rfidConnectionText,rfidTimingText} from './rfidFeedback'

const props = defineProps<{ kind: 'rfid' | 'detection' | 'sensors' }>()
const store = inject(consoleKey)!
const cameraNames = { front: '前摄', rear: '后摄', lowlight: '微光' } as const
type Camera = keyof typeof cameraNames
type Gates = Record<Camera, boolean>
interface Automatic { enabled: boolean; serverManaged: boolean }
interface Armed { yolo: boolean; cameras: Gates; detectorReady: Gates }
const automatic = ref<Automatic | null>(null)
const armed = ref<Armed | null>(null)
const loading = ref(false)
const busy = computed(() => store.busy)
const error = ref('')
const operation = computed(() => store.settingsOperation)
const needsRead = computed(() => operation.value.uncertain)
let generation = 0
let disposed = false
let readController: AbortController | undefined

function isRecord(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) }
function validGates(value: unknown): value is Gates { return isRecord(value) && Object.keys(cameraNames).every(key => typeof value[key] === 'boolean') }
function parseAutomatic(value: unknown): Automatic {
  if (!isRecord(value) || typeof value.enabled !== 'boolean' || typeof value.serverManaged !== 'boolean') throw new Error('自动 RFID 响应字段缺失或类型错误，禁止应用；请重新读取')
  return { enabled: value.enabled, serverManaged: value.serverManaged }
}
function parseArmed(value: unknown): Armed {
  if (!isRecord(value) || typeof value.yolo !== 'boolean' || !validGates(value.cameras) || !validGates(value.detectorReady)) throw new Error('检测响应字段缺失或类型错误，禁止应用；请重新读取')
  return { yolo: value.yolo, cameras: { ...value.cameras }, detectorReady: { ...value.detectorReady } }
}
const endpoint = (kind: typeof props.kind) => kind === 'rfid' ? '/api/rfid/auto-scan' : '/api/detections/armed'
function accept(kind: typeof props.kind, value: unknown) {
  if (kind === 'rfid') automatic.value = parseAutomatic(value)
  else if (kind === 'detection') armed.value = parseArmed(value)
}
async function load() {
  readController?.abort()
  const version = ++generation
  const kind = props.kind
  const confirmationVersion = operation.value.pending ? null : operation.value.version
  automatic.value = null; armed.value = null; error.value = ''
  if (kind === 'sensors') { loading.value = false; return }
  loading.value = true
  const controller = readController = new AbortController()
  try {
    const value = await request(endpoint(kind), { signal: controller.signal })
    if (!disposed && version === generation) { accept(kind, value); store.confirmSettingsRead(kind, value, confirmationVersion) }
  } catch (reason) {
    if (!disposed && version === generation) error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    if (!disposed && version === generation) loading.value = false
  }
}
const activeTask = computed(() => !!store.task.data && !['FAILED', 'CANCELED', 'SUCCEEDED'].includes(store.task.data.status))
const connectionBlock = computed(() => {
  if (store.health.stale || store.health.error || store.health.data?.status !== 'UP' || store.robot.stale || store.robot.error || !store.robot.data?.reachable || store.robot.data.stale || store.now - store.robot.updatedAt > 15000) return '连接或机器人状态不可用，禁止写入；请等待控制台状态恢复'
  return ''
})
const modificationBlock = computed(() => {
  if(store.configuration.uncertain)return '上次配置写入结果未知，请先在顶部读取对应状态并核对'
  if(store.directOperation.uncertain)return '上一直接控制结果未确认，请先在顶部现场核对'
  if (connectionBlock.value) return connectionBlock.value
  if (store.busy || store.pendingLaunch) return '任务操作尚未确认，禁止修改设置'
  if (activeTask.value) return '存在活动任务，任务结束后才可修改检测和自动 RFID'
  if (store.task.stale || store.task.error || store.task.loading) return '任务状态未知，禁止修改设置'
  return ''
})
const applyDisabled = computed(() => busy.value || loading.value || needsRead.value || !!modificationBlock.value || (props.kind === 'rfid' ? !automatic.value || automatic.value.serverManaged : !armed.value))

async function write(scan = false) {
  if(store.configuration.uncertain){error.value='上次配置写入结果未知，请先在顶部核对';return}
  if (busy.value || loading.value || (scan ? !!connectionBlock.value || needsRead.value || store.directOperation.uncertain : applyDisabled.value)) return
  const kind = props.kind
  const version = generation
  const payload = kind === 'rfid' ? { enabled: automatic.value?.enabled } : { yolo: armed.value?.yolo, cameras: armed.value?.cameras }
  error.value = ''
  const value = await store.writeSettings(scan ? 'scan' : kind === 'rfid' ? 'rfid' : 'detection', payload)
  if (!disposed && generation === version && value && !scan) accept(kind, value)
}
async function checkScan() {
  if (busy.value || loading.value) return
  readController?.abort()
  const version = ++generation
  const confirmationVersion = operation.value.pending ? null : operation.value.version
  const controller = readController = new AbortController()
  loading.value = true; error.value = ''
  store.confirmSettingsRead('scan', null, confirmationVersion)
  try {
    const value = await request('/api/rfid/scans/current', { signal: controller.signal })
    if (!disposed && generation === version) {
      if (!isRecord(value) || typeof value.online !== 'boolean' || !('job' in value)) throw new Error('扫描任务反馈字段缺失，无法核对；保留操作锁')
      store.confirmSettingsRead('scan', value, confirmationVersion)
    }
  } catch (reason) {
    if (!disposed && generation === version) error.value = reason instanceof Error ? reason.message : String(reason)
  } finally { if (!disposed && generation === version) loading.value = false }
}
function releaseScan() {
  const confirmed = window.confirm('原读卡请求结果仍无法关联。请先在设备侧核对，确认当前没有运行中的扫码。解除等待只清除本地操作锁，不等于读卡通过，也不会重发命令。确认解除？')
  store.releaseUncertainScan(confirmed)
}

const robot = computed(() => store.robot.data)
const robotStatus = (value: boolean | undefined) => store.robot.stale || robot.value?.stale || !robot.value?.reachable ? '未知 / 数据不可用' : value === true ? '就绪' : value === false ? '未就绪' : '未知'
const rfidText = computed(() => {
  const resource = store.rfid
  if (resource.error) return `读卡数据不可用：${resource.error}`
  if (resource.stale) return '读卡数据过期或未就绪'
  if (!resource.data?.online) return store.rfidConnection.data?.online&&!store.rfidConnection.stale?'手持机在线 · 读数已过期，等待新扫描结果':'读卡器离线 / 未就绪'
  const reading = resource.data
  if (reading.status === 'NO_TAG_DETECTED') return '本次未读到标签'
  if (reading.status === 'MULTIPLE_TAGS' || reading.tags?.length > 1) return `多标签：${reading.tags.map(tag => tag.epc || '未知 EPC').join('、')}`
  return `${reading.status || '状态未知'} · ${reading.epc || reading.tags?.[0]?.epc || '暂无 EPC'}${reading.person?.name ? ` · ${reading.person.name}` : ''}`
})
const detectionStatus = computed(() => {
  if (store.detections.error) return `不可用：${store.detections.error}`
  if (store.detections.stale || !store.detections.data) return '未知 / 数据过期'
  const data = store.detections.data as unknown as Record<string, unknown>
  if (!validGates(data.detectorReady)) return '检测端可用性未知'
  return Object.entries(cameraNames).map(([key, label]) => `${label}：${(data.detectorReady as Gates)[key as Camera] ? '可用' : '不可用'}`).join('；')
})
watch(() => props.kind, () => { void load() }, { immediate: true })
onUnmounted(() => { disposed = true; generation++; readController?.abort() })
</script>

<template>
  <section class="operator-settings" :aria-label="kind === 'rfid' ? 'RFID 设置' : kind === 'detection' ? '检测设置' : '传感器状态'">
    <header><span class="eyebrow">{{ kind === 'sensors' ? 'READ ONLY' : 'OPERATOR SETTINGS' }}</span><h2>{{ kind === 'rfid' ? 'RFID 读卡' : kind === 'detection' ? '厂区检测' : '传感器状态' }}</h2></header>
    <p v-if="loading" role="status">正在读取当前设置…</p>
    <p v-if="error" class="feedback error" role="alert">{{ error }}</p>
    <p v-if="operation.error" class="feedback error" role="alert">{{ operation.error }}</p>
    <p v-if="operation.message" class="feedback" role="status">{{ operation.message }}</p>
    <p v-if="operation.pending" class="warning" role="status">设置请求处理中，关闭抽屉不会取消请求；任务启动与重复设置已锁定。</p>
    <p v-else-if="operation.uncertain" class="warning">存在未核实的 {{ operation.kind === 'scan' ? '读卡' : operation.kind === 'rfid' ? '自动 RFID' : '检测' }}写入，禁止重复写入及启动任务；请读取对应状态核对。</p>
    <button v-if="operation.kind === 'scan' && operation.uncertain" data-testid="scan-check" :disabled="busy || loading" @click="checkScan">核对扫描任务（只读）</button>
    <button v-if="store.canReleaseUncertainScan()" data-testid="scan-release" :disabled="loading" @click="releaseScan">已在设备侧核对，解除等待</button>
    <template v-if="kind !== 'sensors'">
      <button data-testid="settings-reload" :disabled="busy" @click="load">{{ loading ? '重新读取中…' : '重新读取状态' }}</button>
      <p v-if="modificationBlock" class="warning">{{ modificationBlock }}</p>
      <template v-if="kind === 'rfid'">
        <p>自动扫描仅修改现有后台自动读卡开关。人员登记与画面人物身份不能仅凭标签关联。</p>
        <p v-if="automatic?.serverManaged" class="warning">当前由后台管理，自动 RFID 开关不可在此修改。</p>
        <label class="toggle"><input data-testid="auto-rfid" type="checkbox" :checked="automatic?.enabled" :disabled="applyDisabled" @change="automatic && (automatic.enabled = ($event.target as HTMLInputElement).checked)">自动 RFID 扫描 <span>{{ automatic ? automatic.enabled ? '开启' : '关闭' : '未知' }}</span></label>
        <button data-testid="settings-apply" class="primary" :disabled="applyDisabled" @click="write()">{{ busy ? '正在提交…' : '应用自动 RFID 设置' }}</button>
        <div class="reading"><h3>一次读卡</h3><p>显式下发一次读卡，不自动重试；请求成功不等于已读到标签。</p><button data-testid="rfid-scan" :disabled="busy || loading || !!connectionBlock || needsRead || store.directOperation.uncertain" @click="write(true)">下发一次读卡</button><p>{{ rfidConnectionText(store.rfidConnection.stale ? null : store.rfidConnection.data) }}</p><small v-if="store.rfidConnection.data?.lastSeenAt">最近心跳（服务端时间）：{{ store.rfidConnection.data.lastSeenAt }}</small><p data-testid="settings-rfid-reading">{{ rfidText }}</p><small>{{ rfidTimingText(store.rfid.data) }}</small><p v-if="store.rfidConnection.error" class="error">扫描连接反馈不可用：{{ store.rfidConnection.error }}。核对 APK 与网页是否连接同一服务。</p></div>
      </template>
      <template v-else>
        <p>这些开关只作用于现有平台检测与任务触发门控，不启动硬件推理，也不修改相机参数。</p>
        <label class="toggle"><input data-testid="yolo-gate" type="checkbox" :checked="armed?.yolo" :disabled="applyDisabled" @change="armed && (armed.yolo = ($event.target as HTMLInputElement).checked)">平台检测总开关 <span>{{ armed ? armed.yolo ? '开启' : '关闭' : '未知' }}</span></label>
        <label v-for="(label, camera) in cameraNames" :key="camera" class="toggle"><input :data-testid="`camera-${camera}`" type="checkbox" :checked="armed?.cameras[camera]" :disabled="applyDisabled" @change="armed && (armed.cameras[camera] = ($event.target as HTMLInputElement).checked)">{{ label }}检测门控 <span>{{ armed ? armed.detectorReady[camera] ? '检测端可用' : '检测端不可用' : '可用性未知' }}</span></label>
        <button data-testid="settings-apply" class="primary" :disabled="applyDisabled" @click="write()">{{ busy ? '正在提交…' : '应用检测设置' }}</button>
      </template>
    </template>
    <template v-else>
      <p>只读反馈，复用控制台状态。此处不配置硬件参数，也不会启动传感器。</p>
      <p v-if="store.health.error" class="feedback error">网关：{{ store.health.error }}</p>
      <p v-if="store.robot.error" class="feedback error">机器人：{{ store.robot.error }}</p>
      <dl><div><dt>网关 / 机器人</dt><dd>{{ store.health.stale || store.health.data?.status !== 'UP' ? '网关未知 / 不可用' : '网关在线' }} · {{ !store.robot.stale && robot?.reachable && !robot.stale ? '机器人在线' : '机器人未知 / 离线' }}</dd></div><div><dt>定位</dt><dd>{{ robotStatus(robot?.localizationReady) }}</dd></div><div><dt>导航</dt><dd>{{ robotStatus(robot?.navigationReady) }}</dd></div><div><dt>电池</dt><dd>{{ !store.robot.stale && !robot?.stale && robot?.reachable && Number.isFinite(robot.batteryPercent) ? `${robot.batteryPercent}%` : '未知 / 数据不可用' }}</dd></div><div><dt>检测</dt><dd>{{ detectionStatus }}</dd></div><div><dt>读卡</dt><dd>{{ rfidText }}</dd></div></dl>
    </template>
    <a class="advanced" :href="legacyHref('/internal.html')" target="_blank" rel="noopener">高级诊断工具 ↗</a>
  </section>
</template>

<style scoped>
.operator-settings{color:#dce7eb;background:#17242b;padding:20px;min-width:0;font-size:14px;line-height:1.6}.eyebrow{font-size:11px;letter-spacing:.14em;color:#6ad9dc}h2{font-size:22px;margin:4px 0 18px}h3{font-size:16px;margin:0}p{color:#aebfc8;overflow-wrap:anywhere}button,.advanced{min-height:44px;border:1px solid #465c68;border-radius:6px;background:#233740;color:#e0edf2;padding:10px 14px;font:inherit;cursor:pointer}button{width:100%}button.primary{background:#17565c;border-color:#3b969d;margin:12px 0}button:disabled{opacity:.5;cursor:not-allowed}.toggle{min-height:52px;display:flex;align-items:center;gap:10px;border-bottom:1px solid #30434d}.toggle input{width:22px;height:22px;accent-color:#56ced0}.toggle span{margin-left:auto;font-size:12px;color:#9db6c1}.reading{margin-top:20px;padding-top:16px;border-top:1px solid #3a505c}.feedback{padding:12px;background:#173d41;border-left:3px solid #5ccdd0}.feedback.error{color:#ffb4a6;background:#3d282b;border-color:#e28a78}.warning{color:#e8c37b}.advanced{display:flex;align-items:center;justify-content:center;margin-top:24px;text-decoration:none}dl{margin:0}dl>div{padding:12px 0;border-bottom:1px solid #30434d}dt{color:#90a8b5;font-size:12px}dd{margin:4px 0 0;overflow-wrap:anywhere}small{color:#9bb2bd}button:focus-visible,input:focus-visible,a:focus-visible{outline:2px solid #68e0e2;outline-offset:3px}
</style>
