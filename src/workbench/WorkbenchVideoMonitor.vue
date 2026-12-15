<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Settings2, Video as VideoIcon } from 'lucide-vue-next'
import { request } from '../m20-console/api'
import { createPoller, createResource, type Resource } from '../m20-console/polling'
import type { DetectionStreams, Video } from '../m20-console/types'
import VideoPlayer from '../m20-console/VideoPlayer.vue'
import { emptyProfiles, readProfiles, saveProfiles, validateMediaUrl } from '../m20-console/videoProfiles'
import type { MediaSetting, VideoProfiles, VideoRoute } from '../m20-console/videoProfiles'
import { readVideoWall, saveVideoWall, type WindowCount } from '../m20-console/videoWall'
import { canonicalVideoSourceId, resolveWorkbenchVideoSources, workbenchPlaybackSource, workbenchVideoDefaults,
  workbenchVideoDefaultUrl,
  type WorkbenchVideoSource } from './workbenchVideoSources'

const props = defineProps<{ detectionPreview?: boolean }>()
const emit = defineEmits<{ back: [] }>()
const restored = readProfiles()
const wall = readVideoWall()
const profiles = ref(restored.profiles)
const route = ref(restored.route)
const count = ref(wall.count)
const selected = ref(wall.selected)
const windows = reactive(wall.windows.map(slot => ({ ...slot, sourceId: canonicalVideoSourceId(slot.sourceId) })))
// Opening settings must not acquire a preview lease or change the saved video wall.
const previewSource = ref('')
const previewStarted = ref(false)
// History navigation can reuse this component for both the wall and preview.
watch(() => props.detectionPreview, () => {
  previewSource.value = ''
  previewStarted.value = false
}, { flush: 'sync' })
const profileError = ref(restored.error)
const preferenceError = ref(wall.error)
const layouts = [[1, '单屏'], [2, '双屏'], [4, '四屏']] as const
const profileRoutes: VideoRoute[] = ['local', 'server']

const video = reactive(createResource<Video>())
const detections = reactive(createResource<DetectionStreams>())
const cameraStatus = reactive(createResource<{ chargeState: number; reachable: boolean; stale: boolean }>())
const previewControl = reactive(createResource<{ camera?: string; current?: string }>())
const controller = new AbortController()

async function loadSources<T>(resource: Resource<T>, path: string) {
  try {
    const data = await request<T>(path, { signal: controller.signal })
    if (!controller.signal.aborted) resource.accept(data)
  } catch (error) {
    if (!controller.signal.aborted) resource.fail(error)
  }
}

const poller = createPoller(async () => {
  await Promise.all([
    loadSources(video, '/api/system/video'),
    loadSources(detections, '/api/detections'),
    loadSources(cameraStatus, '/api/robot/status'),
    loadSources(previewControl, '/api/m20-detection/source'),
  ])
}, 15000)
onMounted(() => poller.start())
onBeforeUnmount(() => {
  poller.stop()
  controller.abort()
})

const defaults = computed(() => workbenchVideoDefaults(video.data, detections.data))
const sources = computed(() => resolveWorkbenchVideoSources(defaults.value, profiles.value, route.value))
const previewOptions = computed(() => sources.value.filter(source => source.id.startsWith('detected:') && source.url && !stale(source)))
const visiblePanes = computed(() => (props.detectionPreview
  ? [{ sourceId: previewSource.value }] : windows.slice(0, count.value)).map(slot => ({
  ...slot,
  source: sources.value.find(source => source.id === slot.sourceId),
})))

function previewIssue(source?: WorkbenchVideoSource) {
  if (source?.group !== 'detections' || source.profileSourceId || !source.id.startsWith('detected:')) return ''
  const robot = cameraStatus.data
  const front = source.id === 'detected:front'
  const issues = []
  if (cameraStatus.stale || !robot?.reachable || robot.stale !== false) issues.push('机器狗状态待核实')
  else if (robot.chargeState === 2) issues.push('机器狗正在充电，识别暂停')
  if (front && (previewControl.stale || !previewControl.data)) {
    issues.push(previewControl.loading ? '正在核对检测源' : '检测预览服务不可用，请检查 Jetson 连接')
  } else if (front && !previewControl.data?.camera && !previewControl.data?.current) {
    issues.push('检测源返回的相机信息不完整')
  }
  if (!front && detections.data?.detectorReady?.rear === false) issues.push('后摄识别流未就绪')
  return issues.join('。')
}

const sourceNotice = computed(() => {
  if (props.detectionPreview) {
    if (detections.loading && !previewOptions.value.length) return '正在读取检测源…'
    if (!previewOptions.value.length) return '暂无可用检测源，请核对检测服务或配置视频地址。'
    return previewStarted.value ? '' : '选择检测源后开始预览。'
  }
  if (route.value !== 'local') return ''
  if (video.error && detections.error) return '视频源目录暂不可用，仍可手动配置播放地址。'
  if (video.error) return '设备视频源暂不可用。'
  if (detections.error) return '检测视频源暂不可用。'
  return ''
})

function stale(source?: WorkbenchVideoSource) {
  if (!source?.url || source.profileSourceId) return false
  if (source.group === 'detections') return detections.stale
  return source.group === 'video' && video.stale
}

function persistWall() {
  try {
    saveVideoWall({ count: count.value, selected: selected.value, windows })
    preferenceError.value = ''
  } catch (error) {
    preferenceError.value = error instanceof Error ? error.message : '多屏偏好未保存'
  }
}

function setCount(value: WindowCount) {
  count.value = value
  if (selected.value >= value) selected.value = 0
  persistWall()
}

function selectSource(index: number, event: Event) {
  if (props.detectionPreview) {
    previewSource.value = (event.target as HTMLSelectElement).value
    previewStarted.value = Boolean(previewSource.value)
    return
  }
  const slot = windows[index]
  if (!slot) return
  slot.sourceId = canonicalVideoSourceId((event.target as HTMLSelectElement).value)
  selected.value = index
  persistWall()
}

const dialog = ref<HTMLDialogElement | null>(null)
const draft = ref(emptyProfiles())
const draftRoute = ref<VideoRoute>(route.value)
const draftSourceId = ref('')
const formError = ref('')
const settingsSources = computed(() => resolveWorkbenchVideoSources(defaults.value, draft.value, draftRoute.value))
const settingsSource = computed(() => settingsSources.value.find(source => source.id === draftSourceId.value))
const currentSetting = computed(() => {
  const source = settingsSource.value
  return source ? draft.value[draftRoute.value][source.profileSourceId ?? source.id] : undefined
})
const defaultAddress = computed(() => {
  const source = defaults.value.find(item => item.id === draftSourceId.value)
  return source ? workbenchVideoDefaultUrl(source, draftRoute.value) : ''
})

function updateSetting(partial: Partial<MediaSetting>) {
  if (!settingsSource.value) return
  const setting = currentSetting.value || { url: '', kind: settingsSource.value.kind }
  draft.value[draftRoute.value][settingsSource.value.id] = { ...setting, ...partial }
  formError.value = ''
}

const draftUrl = computed({ get: () => currentSetting.value?.url || '', set: url => updateSetting({ url }) })
const draftKind = computed({
  get: () => currentSetting.value?.kind ?? settingsSource.value?.kind ?? 'frame',
  set: kind => updateSetting({ kind }),
})

function chooseSettingsSource(preferred?: string) {
  const results = settingsSources.value
  draftSourceId.value = results.find(source => source.id === preferred)?.id
    || results.find(source => source.group === 'video')?.id || results[0]?.id || ''
}

function editSettings() {
  draft.value = { local: { ...profiles.value.local }, server: { ...profiles.value.server } }
  draftRoute.value = route.value
  formError.value = ''
  chooseSettingsSource(windows[selected.value]?.sourceId)
  dialog.value?.showModal()
}

function changeDraftRoute() {
  chooseSettingsSource(draftSourceId.value)
  formError.value = ''
}

function normalizeDraft(): VideoProfiles | null {
  const next = emptyProfiles()
  for (const profile of profileRoutes) {
    for (const [id, setting] of Object.entries(draft.value[profile])) {
      const url = setting.url.trim()
      const error = validateMediaUrl(url)
      if (error) {
        draftRoute.value = profile
        draftSourceId.value = id
        formError.value = error
        return null
      }
      // An empty address for a named camera resets the URL without reviving a legacy alias.
      if (url || (id && canonicalVideoSourceId(id) === id)) next[profile][id] = { url, kind: setting.kind }
    }
  }
  return next
}

function saveSettings() {
  const next = normalizeDraft()
  if (!next) return
  try {
    saveProfiles(next, undefined, draftRoute.value)
    profiles.value = next
    route.value = draftRoute.value
    profileError.value = ''
    dialog.value?.close()
  } catch (error) {
    formError.value = error instanceof Error ? error.message : '视频配置未保存'
  }
}
</script>

<template>
  <section class="monitor" data-testid="workbench-video" aria-labelledby="workbench-video-title">
    <header class="monitor-toolbar">
      <h2 id="workbench-video-title">{{ detectionPreview ? '检测预览' : '视频监控' }}</h2>
      <div class="monitor-actions">
        <button v-if="detectionPreview" type="button" class="button" @click="emit('back')">返回检测设置</button>
        <div v-else class="monitor-layout" role="group" aria-label="画面布局">
          <button v-for="[value, label] in layouts" :key="value" type="button" class="toolbar-button"
            :data-testid="`video-layout-${value}`" :aria-pressed="count === value" @click="setCount(value)">{{ label }}</button>
        </div>
        <button type="button" class="button monitor-config" data-testid="video-edit" @click="editSettings">
          <Settings2 :size="16" aria-hidden="true" />配置视频地址
        </button>
      </div>
    </header>

    <p v-if="profileError" class="monitor-message monitor-error" role="alert">{{ profileError }}</p>
    <p v-if="preferenceError || sourceNotice" class="monitor-message" role="status">{{ preferenceError || sourceNotice }}</p>

    <div class="monitor-grid" :data-count="detectionPreview ? 1 : count">
      <article v-for="(pane, index) in visiblePanes" :key="index" class="panel monitor-pane"
        :data-testid="`video-window-${index + 1}`" :aria-label="`视频窗口 ${index + 1}`">
        <label class="monitor-pane-heading">
          <span>窗口 {{ index + 1 }}</span>
          <select :value="pane.sourceId" :data-testid="`video-select-${index + 1}`" :aria-label="`窗口 ${index + 1} 视频源`"
            @change="selectSource(index, $event)">
            <option value="">选择视频源</option>
            <option v-for="source in detectionPreview ? previewOptions : sources" :key="source.id" :value="source.id">{{ source.name }}</option>
          </select>
        </label>
        <div class="monitor-player">
          <div v-if="previewIssue(pane.source)" class="monitor-empty" role="status" data-testid="preview-issue">
            <p>{{ previewIssue(pane.source) }}</p>
            <small>页面会自动复查。可在视频监控中查看原始画面。</small>
          </div>
          <VideoPlayer v-else-if="pane.sourceId && (!detectionPreview || previewOptions.some(s => s.id === pane.sourceId))" :source="workbenchPlaybackSource(pane.source)" :window-id="index + 1"
            :enabled="true" :stale="stale(pane.source)" />
          <div v-else class="monitor-empty">
            <VideoIcon :size="25" :stroke-width="1.5" aria-hidden="true" />
            <p>选择视频源后显示画面</p>
          </div>
        </div>
      </article>
    </div>

    <dialog ref="dialog" class="monitor-dialog" aria-labelledby="video-config-title">
      <form class="monitor-form" @submit.prevent="saveSettings">
        <h2 id="video-config-title">配置视频地址</h2>
        <label>
          <span>视频线路</span>
          <select v-model="draftRoute" data-testid="video-profile" autofocus @change="changeDraftRoute">
            <option value="local">本地 · 局域网</option>
            <option value="server">服务器 · 已部署媒体服务</option>
          </select>
        </label>
        <label>
          <span>视频源</span>
          <select v-model="draftSourceId" data-testid="video-settings-source" @change="formError = ''">
            <option v-for="source in settingsSources" :key="source.id" :value="source.id">{{ source.name }}</option>
          </select>
        </label>
        <label>
          <span>播放协议</span>
          <select v-model="draftKind" data-testid="video-kind" :disabled="!settingsSource">
            <option value="frame">WebRTC 播放器页面</option>
            <option value="mjpeg">MJPEG 图像流</option>
          </select>
        </label>
        <label>
          <span>播放地址</span>
          <input v-model="draftUrl" data-testid="video-address" type="text" autocomplete="off" spellcheck="false"
            :disabled="!settingsSource" :placeholder="defaultAddress || '/media/camera-front/'">
          <small>{{ draftRoute === 'local' || defaultAddress ? '使用工作台同源地址，留空使用默认值。' : '使用工作台同源地址，留空停用此视频源。' }}</small>
        </label>
        <p v-if="formError" class="monitor-message monitor-error" role="alert">{{ formError }}</p>
        <div class="monitor-form-actions">
          <button type="button" class="button" @click="dialog?.close()">取消</button>
          <button type="submit" class="button button-accent" data-testid="video-save">保存到此浏览器</button>
        </div>
      </form>
    </dialog>
  </section>
</template>

<style scoped>
.monitor {
  --ui-frame: var(--inset);
  --ui-muted: var(--muted);
  container-type: inline-size;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.monitor-toolbar,
.monitor-actions,
.monitor-layout,
.monitor-form-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.monitor-toolbar {
  justify-content: space-between;
  flex-wrap: wrap;
  padding: 6px 10px;
  border-bottom: 1px solid var(--line);
}

.monitor-toolbar h2 { font-size: 1.08rem; }
.monitor-actions { flex-wrap: wrap; }
.monitor-layout {
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--inset);
}

.monitor-actions button { min-height: 36px; }
.monitor-message { padding: 5px 10px; color: var(--muted); font-size: .82rem; }
.monitor-error { color: var(--danger); }
.monitor-grid {
  display: grid;
  flex: 1;
  min-height: 0;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  gap: 4px;
}
.monitor-grid:is([data-count='2'], [data-count='4']) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.monitor-grid[data-count='4'] { grid-template-rows: repeat(2, minmax(0, 1fr)); }
.monitor-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border-radius: 0;
}
.monitor-pane-heading {
  display: grid;
  flex: none;
  grid-template-columns: auto minmax(0, 330px);
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  color: var(--muted);
  font-size: .8rem;
}

.monitor select,
.monitor input {
  min-width: 0;
  min-height: 36px;
  width: 100%;
  border: 1px solid var(--field-line);
  border-radius: 5px;
  background: var(--inset);
  color: var(--text);
  padding: 5px 8px;
  font-size: .86rem;
  text-overflow: ellipsis;
}

.monitor-player {
  flex: 1;
  min-height: 0;
  border-top: 1px solid var(--line);
  background: var(--inset);
}

.monitor-empty {
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 8px;
  height: 100%;
  padding: 10px;
  color: var(--muted);
  text-align: center;
  font-size: .83rem;
}

.monitor-dialog {
  width: min(460px, calc(100vw - 28px));
  max-height: calc(100dvh - 28px);
  padding: 0;
  border: 1px solid var(--field-line);
  border-radius: 9px;
  background: var(--panel);
  color: var(--text);
}

.monitor-dialog::backdrop { background: rgb(0 0 0 / 55%); }
.monitor-form { display: grid; gap: 13px; padding: 18px; }
.monitor-form h2 { font-size: 1.04rem; }
.monitor-form label { display: grid; gap: 5px; font-size: .82rem; }
.monitor-form small { color: var(--muted); }
.monitor-form-actions { justify-content: flex-end; margin-top: 2px; }
.monitor-form-actions button { min-height: 34px; }

@container (max-width: 610px) {
  .monitor-grid:is([data-count='2'], [data-count='4']) { grid-template-columns: minmax(0, 1fr); }
  .monitor-grid[data-count='2'] { grid-template-rows: repeat(2, minmax(0, 1fr)); }
  .monitor-grid[data-count='4'] { grid-template-rows: repeat(4, minmax(0, 1fr)); }
  .monitor-pane-heading { padding: 4px 6px; }
  .monitor-pane-heading select { min-height: 30px; }
}
</style>
