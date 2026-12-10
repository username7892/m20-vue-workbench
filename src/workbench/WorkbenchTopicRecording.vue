<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { HttpError, request } from '../m20-console/api'
import { createPoller } from '../m20-console/polling'
import type { Task } from '../m20-console/types'

interface TopicOption { id: string; label: string; name: string; source: string; default?: boolean }
interface Recording {
  id: string; name?: string; state: 'starting' | 'recording' | 'stopping' | 'packing' | 'ready' | 'error'
  topics: TopicOption[]; counts: number[]; bytes: number; error: string; autoStop?: boolean; stopReason?: string
}
interface Status { available: boolean; topics: TopicOption[]; recording: Recording | null; freeBytes?: number | null }
interface Archive { id: string; filename: string; bytes: number }
interface HistoryPage { recordings: Archive[]; nextBefore: string | null }

const props = defineProps<{ task?: Task | null; visible: boolean }>()
const endpoint = '/api/workbench/topic-recordings'
const downloadKey = 'm20-topic-recording-download'
const status = shallowRef<Status | null>(null)
const selected = ref<string[] | null>(null)
const recordingName = ref('')
const autoStop = ref(false)
const extraTopics = shallowRef<TopicOption[] | null>(null)
const topicFilter = ref('')
const readingTopics = ref(false)
const catalogError = ref('')
const pending = ref(false)
const error = ref('')
const readError = ref('')
const historyOpen = ref(false)
const history = shallowRef<HistoryPage | null>(null)
const historyLoading = ref(false)
const historyError = ref('')
let version = 0
let downloadId = ''
try { downloadId = sessionStorage.getItem(downloadKey) ?? '' } catch { /* Stay within this page. */ }

const recording = computed(() => status.value?.recording)
const primaryTopics = computed(() => status.value?.topics.filter(topic => topic.id !== 'rtk-xyz') ?? [])
const moreTopics = computed(() => [
  ...(status.value?.topics.filter(topic => topic.id === 'rtk-xyz') ?? []),
  ...(extraTopics.value ?? []),
])
const matchingTopics = computed(() => moreTopics.value.filter(topic => topic.name.toLowerCase().includes(topicFilter.value.trim().toLowerCase())))
const ongoing = computed(() => ['starting', 'recording', 'stopping', 'packing'].includes(recording.value?.state ?? ''))
const canStart = computed(() => props.task?.status === 'RUNNING' && status.value?.available && !readError.value && !ongoing.value && !!selected.value?.length)
const states = { starting: '连接 ROS 话题…', recording: '录制中', stopping: '正在停止…', packing: '正在压缩…', ready: '录制包已生成', error: '录制未完成' }
const href = (id: string) => `${endpoint}/${encodeURIComponent(id)}/download`
const formatSize = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${(bytes / 1e6).toFixed(1)} MB`

function rememberDownload(id: string) {
  downloadId = id
  try {
    if (id) sessionStorage.setItem(downloadKey, id)
    else sessionStorage.removeItem(downloadKey)
  } catch { /* Stay within this page. */ }
}

function downloadArchive(id: string) {
  rememberDownload('')
  const link = document.createElement('a')
  link.href = href(id)
  link.download = ''
  link.click()
}

async function checkDownload(current: Recording | null, requestVersion: number) {
  const id = downloadId
  if (!id) return
  if (current?.id === id) {
    if (current.state === 'ready') downloadArchive(id)
    else if (current.state === 'error') rememberDownload('')
    return
  }
  try {
    await request(href(id), { method: 'HEAD' }, 5000)
    if (version === requestVersion && downloadId === id) downloadArchive(id)
  } catch (reason) {
    if (reason instanceof HttpError && reason.status === 404 && version === requestVersion && downloadId === id) {
      rememberDownload('')
    }
  }
}

async function readTopics() {
  readingTopics.value = true
  catalogError.value = ''
  try {
    const topics = await request<TopicOption[]>(`${endpoint}/topics`, {}, 15000)
    if (!topics) throw new Error('106 话题列表为空')
    extraTopics.value = topics
    const available = new Set([...(status.value?.topics ?? []), ...topics].map(topic => topic.id))
    if (selected.value) selected.value = selected.value.filter(id => available.has(id))
  } catch (reason) { catalogError.value = (reason as Error).message }
  finally { readingTopics.value = false }
}

async function readHistory(before?: string | null) {
  if (historyLoading.value) return
  historyLoading.value = true
  historyError.value = ''
  try {
    const query = before ? `?before=${encodeURIComponent(before)}` : ''
    const page = await request<HistoryPage>(`${endpoint}/history${query}`)
    if (!page) throw new Error('录制包历史响应为空')
    history.value = before && history.value
      ? { ...page, recordings: [...history.value.recordings, ...page.recordings] }
      : page
  } catch (reason) { historyError.value = (reason as Error).message }
  finally { historyLoading.value = false }
}

function toggleHistory(event: Event) {
  historyOpen.value = (event.currentTarget as HTMLDetailsElement).open
  if (historyOpen.value) void readHistory()
}

async function refresh() {
  if (!props.visible && !downloadId) return
  const requestVersion = version
  try {
    const data = await request<Status>(endpoint)
    if (!data || requestVersion !== version) return
    const previous = recording.value
    status.value = data
    readError.value = ''
    if (selected.value === null) selected.value = data.topics.filter(topic => topic.default).map(topic => topic.id)
    const finished = data.recording
    if (historyOpen.value && finished?.state === 'ready' && (finished.id !== previous?.id || previous?.state !== 'ready')) {
      void readHistory()
    }
    if (data.available) await checkDownload(finished, requestVersion)
  } catch (reason) { if (requestVersion === version) readError.value = (reason as Error).message }
}

async function operate(action: 'start' | 'stop') {
  if (pending.value) return
  const task = props.task
  const current = recording.value
  if (action === 'start' && (!canStart.value || !task)) return
  if (action === 'stop' && !current) return
  pending.value = true
  error.value = ''
  version++
  try {
    if (action === 'stop') rememberDownload(current!.id)
    const job = await request<Recording>(action === 'start' ? `${endpoint}/start` : `${endpoint}/${encodeURIComponent(current!.id)}/stop`, {
      method: 'POST',
      ...(action === 'start' ? { body: JSON.stringify({ taskId: task!.id, topics: selected.value, name: recordingName.value, startedAt: Date.now(), autoStop: autoStop.value }) } : {}),
    })
    if (job && status.value) {
      status.value = { ...status.value, recording: job }
      if (action === 'start') {
        rememberDownload(job.id)
        recordingName.value = ''
      }
    }
  } catch (reason) { error.value = (reason as Error).message }
  finally {
    pending.value = false
    version++
    void refresh()
  }
}

const poller = createPoller(refresh, 1800)
onMounted(poller.start)
onUnmounted(() => { version++; poller.stop() })
</script>

<template>
  <section v-show="visible" class="recording-panel" aria-label="巡检话题录制">
    <h3>巡检话题录制</h3>
    <p v-if="status?.available && status.freeBytes != null">GOS 剩余空间 {{ formatSize(status.freeBytes) }}</p>
    <label v-if="status?.available && !ongoing" class="recording-name">
      <span>录制名称</span>
      <input v-model="recordingName" type="text" maxlength="80" :disabled="pending" autocomplete="off"
        placeholder="留空用地图名＋路线名＋时间">
    </label>
    <fieldset v-if="status?.available" :disabled="ongoing || pending">
      <legend>选择 topic</legend>
      <label v-for="topic in primaryTopics" :key="topic.id" class="recording-topic">
        <input v-model="selected" type="checkbox" :value="topic.id">
        <span>{{ topic.label }} <small>{{ topic.source }}</small></span>
      </label>
      <details @toggle="($event.target as HTMLDetailsElement).open && !extraTopics && !readingTopics && readTopics()">
        <summary>更多 ROS 话题</summary>
        <button type="button" class="button" :disabled="readingTopics" @click="readTopics">刷新话题</button>
        <p v-if="readingTopics" role="status">正在读取 106 上发布的话题</p>
        <p v-else-if="catalogError" role="alert">{{ catalogError }}</p>
        <p v-else-if="extraTopics?.length === 0">没有发现其他可录制的话题</p>
        <template v-if="moreTopics.length">
          <input v-model="topicFilter" type="search" aria-label="搜索 ROS 话题" placeholder="搜索话题名称">
          <p v-if="!matchingTopics.length">没有匹配的话题</p>
          <div v-else class="recording-topic-list">
            <label v-for="topic in matchingTopics" :key="topic.id" class="recording-topic">
              <input v-model="selected" type="checkbox" :value="topic.id">
              <span><template v-if="topic.label !== topic.name">{{ topic.label }} </template><small>{{ topic.source }}</small></span>
            </label>
          </div>
        </template>
      </details>
    </fieldset>
    <label v-if="status?.available && !ongoing" class="recording-option">
      <input v-model="autoStop" type="checkbox" :disabled="pending">
      巡检结束后自动停止并打包
    </label>
    <p v-if="!status" role="status">正在读取录制状态</p>
    <p v-else-if="!status.available" role="status">GOS 录制服务未配置</p>
    <p v-else-if="!ongoing && task?.status !== 'RUNNING'" role="status">巡检开始运行后可以录制</p>
    <div class="recording-actions">
      <button v-if="ongoing" type="button" class="button" :disabled="pending || !['starting','recording'].includes(recording?.state ?? '')" @click="operate('stop')">停止并下载</button>
      <button v-else-if="status?.available" type="button" class="button button-accent" :disabled="pending || !canStart" @click="operate('start')">开始录制</button>
      <a v-if="recording?.state === 'ready'" class="button" :href="href(recording.id)" download>下载录制包</a>
    </div>
    <p v-if="recording" role="status">{{ states[recording.state] }} · {{ formatSize(recording.bytes) }}</p>
    <p v-if="recording?.stopReason === 'task-ended'">巡检已结束，已自动停止录制</p>
    <p v-else-if="ongoing && recording?.autoStop">巡检结束后自动停止并打包</p>
    <p v-if="recording?.name">{{ recording.name }}{{ recording.state === 'ready' ? '.tar.gz' : '' }}</p>
    <small v-if="recording">{{ recording.topics.map((topic, index) => `${topic.label} ${recording?.counts[index] ?? 0} 条`).join(' · ') }}</small>
    <p v-if="error || readError || recording?.error" role="alert">{{ error || readError || recording?.error }}</p>
    <details v-if="status?.available" @toggle="toggleHistory">
      <summary>历史录制包</summary>
      <ul v-if="history?.recordings.length" class="recording-history">
        <li v-for="item in history.recordings" :key="item.id">
          <a :href="href(item.id)" download>{{ item.filename }}</a>
          <small>{{ formatSize(item.bytes) }}</small>
        </li>
      </ul>
      <p v-if="historyLoading" role="status">正在读取录制历史</p>
      <p v-else-if="historyError" role="alert">{{ historyError }}</p>
      <p v-else-if="history?.recordings.length === 0">暂无历史录制包</p>
      <button v-if="history?.nextBefore" type="button" class="button" :disabled="historyLoading" @click="readHistory(history.nextBefore)">加载更早的录制包</button>
    </details>
  </section>
</template>

<style scoped>
.recording-panel { display: grid; gap: 7px; padding: 8px; border: 1px solid var(--line); border-radius: 7px; }
.recording-panel h3, .recording-panel p { margin: 0; }
.recording-panel h3 { font-size: 13px; }
.recording-panel p, .recording-panel small { font-size: 11px; color: var(--muted); overflow-wrap: anywhere; }
fieldset { min-width: 0; padding: 0; margin: 0; border: 0; }
legend { margin-bottom: 4px; font-size: 12px; color: var(--muted); }
.recording-panel label { display: flex; align-items: center; gap: 6px; min-height: 26px; }
.recording-panel input { flex: none; }
.recording-topic { font-size: 12px; }
.recording-topic small { font-size: 10px; }
.recording-option { font-size: 12px; }
.recording-name span { flex: none; font-size: 12px; }
.recording-name input { flex: 1; min-width: 0; min-height: 30px; padding: 4px 6px; border: 1px solid var(--field-line); border-radius: 5px; background: var(--inset); color: var(--text); }
.recording-panel summary { cursor: pointer; font-size: 12px; }
.recording-panel input[type="search"] { width: 100%; margin: 4px 0; }
.recording-topic-list { max-height: 160px; overflow: auto; }
.recording-history { display: grid; gap: 6px; max-height: 160px; overflow: auto; margin: 6px 0; padding: 0; list-style: none; }
.recording-history li { display: grid; gap: 2px; }
.recording-history a { font-size: 12px; color: var(--accent); overflow-wrap: anywhere; }
.recording-actions { display: flex; flex-wrap: wrap; gap: 6px; }
</style>
