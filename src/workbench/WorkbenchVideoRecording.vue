<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { Download, Square, Video } from 'lucide-vue-next'
import { HttpError, request } from '../m20-console/api'
import { createPoller } from '../m20-console/polling'

type Action = 'start' | 'stop'
interface Recording {
  id: string
  state: 'starting' | 'recording' | 'finalizing' | 'ready' | 'error'
  downloadName?: string
  downloadUrl?: string
  error?: string
  warning?: string
}
interface Status { available: boolean; recording: Recording | null }

const props = defineProps<{ visible: boolean }>()
const endpoint = '/api/workbench/video-recordings'
const downloadKey = 'm20-video-recording-download'
const controller = new AbortController()
const status = shallowRef<Status | null>(null)
const operation = ref<Action | null>(null)
const readError = ref('')
const actionError = ref('')
let version = 0
let downloadId = ''
try { downloadId = sessionStorage.getItem(downloadKey) ?? '' } catch { /* Stay within this page. */ }

const recording = computed(() => status.value?.recording)
const recordingNow = computed(() => recording.value?.state === 'recording')
const starting = computed(() => operation.value === 'start' || recording.value?.state === 'starting')
const finalizing = computed(() => operation.value === 'stop' || recording.value?.state === 'finalizing')
const canStop = computed(() => recordingNow.value || recording.value?.state === 'starting')
const buttonText = computed(() => {
  if (finalizing.value) return '正在打包…'
  if (operation.value === 'start') return '连接相机…'
  if (recordingNow.value) return '结束录像'
  return starting.value ? '取消启动' : '录视频'
})
const buttonHint = computed(() => recordingNow.value ? '结束录像并下载压缩包'
  : starting.value ? '正在连接微光相机和前摄' : '同时录制微光相机和前摄')
const canOperate = computed(() => Boolean(status.value?.available && !operation.value && !finalizing.value
  && (canStop.value || !readError.value)))
const downloadHref = computed(() => recordingLink(recording.value))
const errorMessage = computed(() => actionError.value || readError.value || recording.value?.error)

function recordingLink(recording?: Recording | null) {
  if (recording?.state !== 'ready' || !recording.downloadUrl?.startsWith(endpoint + '/')) return ''
  const url = new URL(recording.downloadUrl, window.location.origin)
  return url.origin === window.location.origin && url.pathname.startsWith(endpoint + '/') ? url.href : ''
}

function rememberDownload(id: string) {
  downloadId = id
  try {
    if (id) sessionStorage.setItem(downloadKey, id)
    else sessionStorage.removeItem(downloadKey)
  } catch { /* Stay within this page. */ }
}

function accept(data: Status) {
  if (recording.value?.id !== data.recording?.id || recording.value?.state !== data.recording?.state) {
    actionError.value = ''
  }
  status.value = data
  readError.value = ''
  const job = data.recording
  if (!downloadId || !job) return
  if (job.id !== downloadId || job.state === 'error') {
    rememberDownload('')
    return
  }
  const href = recordingLink(job)
  if (!href) return
  rememberDownload('')
  const link = document.createElement('a')
  link.href = href
  link.download = job.downloadName ?? ''
  link.click()
}

async function refresh() {
  if ((!props.visible && !downloadId) || operation.value) return
  const readVersion = ++version
  try {
    const data = await request<Status>(endpoint, { signal: controller.signal })
    if (!data) throw new Error('录像状态响应为空')
    if (readVersion === version && !controller.signal.aborted) accept(data)
  } catch (error) {
    if (readVersion === version && !controller.signal.aborted) readError.value = (error as Error).message
  }
}

async function operate() {
  if (!canOperate.value) return
  const job = recording.value
  const action: Action = canStop.value ? 'stop' : 'start'
  operation.value = action
  actionError.value = ''
  version++
  if (action === 'stop' && job) rememberDownload(job.id)
  try {
    const data = await request<Status>(`${endpoint}/${action}`, {
      method: 'POST',
      signal: controller.signal,
      ...(action === 'stop' && job ? { body: JSON.stringify({ id: job.id }) } : {}),
    })
    if (!data) throw new Error('录像请求未返回状态，正在重新读取')
    if (!controller.signal.aborted) accept(data)
  } catch (error) {
    if (controller.signal.aborted) return
    if (action === 'stop' && error instanceof HttpError && error.status < 500) rememberDownload('')
    if (!(error instanceof HttpError)) readError.value = (error as Error).message
    actionError.value = (error as Error).message
  } finally {
    operation.value = null
    if (!controller.signal.aborted) void refresh()
  }
}

const poller = createPoller(refresh, 1600)
onMounted(poller.start)
onBeforeUnmount(() => {
  controller.abort()
  poller.stop()
})
</script>

<template>
  <div v-show="visible" class="video-recording" role="group" aria-label="双路视频录像" data-testid="video-recording">
    <div class="video-recording-actions">
      <button type="button" class="toolbar-button video-recording-toggle" data-testid="video-recording-toggle"
        :class="{ 'video-recording-active': recordingNow }" :disabled="!canOperate"
        :title="buttonHint" @click="operate">
        <Square v-if="recordingNow" :size="13" fill="currentColor" aria-hidden="true" />
        <Video v-else :size="16" :stroke-width="1.8" aria-hidden="true" />
        {{ buttonText }}
      </button>
      <a v-if="downloadHref" class="toolbar-button video-recording-download" data-testid="video-recording-download"
        :href="downloadHref" :download="recording?.downloadName ?? ''" aria-label="重新下载录像压缩包">
        <Download :size="15" :stroke-width="1.8" aria-hidden="true" />下载
      </a>
    </div>
    <span class="video-recording-status" role="status" aria-atomic="true">
      {{ starting ? '正在连接微光相机和前摄' : finalizing ? '正在打包两路视频' : recordingNow ? '正在录制微光相机和前摄' : downloadHref ? '录像压缩包已就绪' : '' }}
    </span>
    <p v-if="errorMessage" class="video-recording-message video-recording-error" role="alert">{{ errorMessage }}</p>
    <p v-else-if="status?.available === false" class="video-recording-message">GOS 录像服务未配置</p>
    <p v-else-if="recording?.warning" class="video-recording-message" role="status">{{ recording.warning }}</p>
  </div>
</template>

<style scoped>
.video-recording { display: grid; gap: 2px; min-width: 0; }
.video-recording-actions { display: flex; align-items: center; gap: 3px; }
.video-recording-toggle { border-color: var(--line); }
.video-recording-toggle.video-recording-active { color: var(--danger); border-color: var(--danger-line); background: var(--danger-surface); }
.video-recording-download { color: var(--accent); text-decoration: none; }
.video-recording-message { max-width: clamp(130px, 24vw, 280px); color: var(--muted); font-size: .71rem; overflow-wrap: anywhere; }
.video-recording-error { color: var(--danger); }
.video-recording-status { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
