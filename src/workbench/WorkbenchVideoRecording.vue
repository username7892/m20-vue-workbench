<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { Download, Square, Video } from 'lucide-vue-next'
import { HttpError, request } from '../m20-console/api'
import { createPoller } from '../m20-console/polling'

type Action = 'start' | 'stop'
interface Stream { id: string; name: string; default: boolean }
interface Recording {
  id: string
  state: 'starting' | 'recording' | 'finalizing' | 'ready' | 'error'
  streamIds: string[]
  downloadName?: string
  downloadUrl?: string
  error?: string
  warning?: string
}
interface Status { available: boolean; streams: Stream[]; recording: Recording | null }

const props = defineProps<{ visible: boolean }>()
const endpoint = '/api/workbench/video-recordings'
const downloadKey = 'm20-video-recording-download'
const selectionKey = 'm20-video-recording-streams'
const controller = new AbortController()
const status = shallowRef<Status | null>(null)
const operation = ref<Action | null>(null)
const readError = ref('')
const actionError = ref('')
const preferred = ref<string[] | null>(null)
try {
  const stored: unknown = JSON.parse(sessionStorage.getItem(selectionKey) ?? 'null')
  if (Array.isArray(stored) && stored.every(id => typeof id === 'string')) preferred.value = stored
} catch { /* Use the server's defaults. */ }
let version = 0
let downloadId = ''
try { downloadId = sessionStorage.getItem(downloadKey) ?? '' } catch { /* Stay within this page. */ }

const recording = computed(() => status.value?.recording)
const streams = computed(() => status.value?.streams ?? [])
const selected = computed(() => streams.value.filter(stream => preferred.value?.includes(stream.id) ?? stream.default).map(stream => stream.id))
const recordingNow = computed(() => recording.value?.state === 'recording')
const starting = computed(() => operation.value === 'start' || recording.value?.state === 'starting')
const finalizing = computed(() => operation.value === 'stop' || recording.value?.state === 'finalizing')
const canStop = computed(() => recordingNow.value || recording.value?.state === 'starting')
const activeJob = computed(() => canStop.value || recording.value?.state === 'finalizing')
const locked = computed(() => Boolean(operation.value) || activeJob.value)
const checkedStreams = computed({
  get: () => activeJob.value ? recording.value?.streamIds ?? selected.value : selected.value,
  set(ids: string[]) {
    if (locked.value) return
    preferred.value = ids
    try { sessionStorage.setItem(selectionKey, JSON.stringify(ids)) } catch { /* Stay within this page. */ }
  },
})
const buttonText = computed(() => {
  if (finalizing.value) return '正在打包…'
  if (operation.value === 'start') return '连接相机…'
  if (recordingNow.value) return '结束录像'
  return starting.value ? '取消启动' : '录视频'
})
const canOperate = computed(() => Boolean(status.value?.available && !operation.value && !finalizing.value
  && (canStop.value || (!readError.value && selected.value.length > 0))))
const downloadHref = computed(() => recordingLink(recording.value))
const errorMessage = computed(() => actionError.value || readError.value || recording.value?.error)
const stateMessage = computed(() => {
  if (starting.value) return '正在连接所选相机'
  if (finalizing.value) return '正在打包录制视频'
  if (recordingNow.value) return '录制中'
  if (!status.value) return '正在读取录像状态'
  if (!status.value.available) return 'GOS 录像服务未配置'
  if (!selected.value.length) return '请至少选择一路视频'
  return downloadHref.value ? '录像压缩包已就绪' : ''
})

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

function downloadArchive(href: string, name = '') {
  rememberDownload('')
  const link = document.createElement('a')
  link.href = href
  link.download = name
  link.click()
}

async function checkPreviousDownload(id: string, requestVersion: number) {
  const href = `${endpoint}/${encodeURIComponent(id)}/download`
  try {
    await request(href, { method: 'HEAD', signal: controller.signal }, 5000)
    if (version === requestVersion && downloadId === id && !controller.signal.aborted) downloadArchive(href)
  } catch (error) {
    if (error instanceof HttpError && error.status === 404 && version === requestVersion && downloadId === id) {
      rememberDownload('')
    }
  }
}

async function accept(data: Status, requestVersion: number) {
  if (recording.value?.id !== data.recording?.id || recording.value?.state !== data.recording?.state) {
    actionError.value = ''
  }
  status.value = data
  readError.value = ''
  const job = data.recording
  if (!downloadId || !data.available) return
  if (!job || job.id !== downloadId) {
    await checkPreviousDownload(downloadId, requestVersion)
    return
  }
  if (job.state === 'error') {
    rememberDownload('')
    return
  }
  const href = recordingLink(job)
  if (href) downloadArchive(href, job.downloadName)
}

async function refresh() {
  if ((!props.visible && !downloadId) || operation.value) return
  const readVersion = ++version
  try {
    const data = await request<Status>(endpoint, { signal: controller.signal })
    if (!data) throw new Error('录像状态响应为空')
    if (readVersion === version && !controller.signal.aborted) await accept(data, readVersion)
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
    const payload = action === 'stop' ? { id: job?.id } : { streamIds: selected.value }
    const data = await request<Status>(`${endpoint}/${action}`, {
      method: 'POST',
      signal: controller.signal,
      body: JSON.stringify(payload),
    })
    if (!data) throw new Error('录像请求未返回状态，正在重新读取')
    if (!controller.signal.aborted) await accept(data, version)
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
  <section v-show="visible" class="video-recording" aria-labelledby="video-recording-heading" data-testid="video-recording">
    <h3 id="video-recording-heading">视频录制</h3>
    <fieldset v-if="status?.available && streams.length" :disabled="locked" class="video-recording-streams">
      <legend>选择视频源</legend>
      <label v-for="stream in streams" :key="stream.id">
        <input v-model="checkedStreams" type="checkbox" :value="stream.id">
        {{ stream.name }}
      </label>
    </fieldset>
    <div class="video-recording-actions">
      <button type="button" class="button" data-testid="video-recording-toggle"
        :class="recordingNow ? 'video-recording-active' : 'button-accent'" :disabled="!canOperate" @click="operate">
        <Square v-if="recordingNow" :size="13" fill="currentColor" aria-hidden="true" />
        <Video v-else :size="16" :stroke-width="1.8" aria-hidden="true" />
        {{ buttonText }}
      </button>
      <a v-if="downloadHref" class="button video-recording-download" data-testid="video-recording-download"
        :href="downloadHref" :download="recording?.downloadName ?? ''" aria-label="重新下载录像压缩包">
        <Download :size="15" :stroke-width="1.8" aria-hidden="true" />下载录制包
      </a>
    </div>
    <p v-if="stateMessage && !errorMessage" class="video-recording-message" role="status">{{ stateMessage }}</p>
    <p v-if="errorMessage" class="video-recording-message video-recording-error" role="alert">{{ errorMessage }}</p>
    <p v-else-if="recording?.warning" class="video-recording-message" role="status">{{ recording.warning }}</p>
  </section>
</template>

<style scoped>
.video-recording { display: grid; gap: 7px; min-width: 0; padding: 8px; border: 1px solid var(--line); border-radius: 7px; }
.video-recording h3 { margin: 0; font-size: 13px; }
.video-recording-streams { display: flex; flex-wrap: wrap; gap: 4px 10px; min-width: 0; padding: 0; margin: 0; border: 0; }
.video-recording-streams legend { margin-bottom: 4px; color: var(--muted); font-size: 12px; }
.video-recording-streams label { display: inline-flex; align-items: center; gap: 5px; min-height: 26px; font-size: 12px; }
.video-recording-streams input { margin: 0; }
.video-recording-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.video-recording-active { color: var(--danger); border-color: var(--danger-line); background: var(--danger-surface); }
.video-recording-download { color: var(--accent); text-decoration: none; }
.video-recording-message { color: var(--muted); font-size: 11px; overflow-wrap: anywhere; }
.video-recording-error { color: var(--danger); }
</style>
