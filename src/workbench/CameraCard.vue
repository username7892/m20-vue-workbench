<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Camera, Maximize2, Minimize2 } from 'lucide-vue-next';
import { renderWorkshop } from './workbenchCameraScene.js';

const props = defineProps({
  compact: Boolean,
  connected: Boolean,
  speed: { type: Number, default: 0 },
  sources: { type: Array, default: () => [] },
});

const demoSources = [
  { id: 'front', label: '前置相机', type: 'demo' },
  { id: 'rear', label: '后置相机', type: 'demo' },
];
const formats = new Set(['video', 'mjpeg', 'iframe']);
const choices = computed(() => {
  const actual = props.sources.filter(source => source?.id && source?.label && formats.has(source.type));
  return actual.length ? actual : demoSources;
});
const selected = ref('front');
const source = computed(() => choices.value.find(item => item.id === selected.value) || choices.value[0]);
const url = computed(() => {
  if (!source.value.url) return '';
  try {
    const address = new URL(source.value.url, location.href);
    if (address.username || address.password || !['http:', 'https:'].includes(address.protocol)) return '';
    return address.href;
  } catch { return ''; }
});

const camera = ref(null);
const frame = ref(null);
const ready = ref(false);
const problem = ref(false);
const feedback = ref('');
const expanded = ref(false);
const attempt = ref(0);
const capturing = ref(false);
let captureRequest;
let frameRequest = 0;
let pictureProbe = 0;
let streamTimeout = 0;

const visibleMedia = computed(() => props.connected && !problem.value && (source.value.type === 'demo' || url.value));
const state = computed(() => {
  if (!props.connected) return '待接入';
  if (problem.value) return '信号中断';
  if (!ready.value) return '等待画面';
  return { demo: '模拟画面', iframe: '播放器已加载' }[source.value.type] || '直播中';
});
const availableSnapshot = computed(() => props.connected && ready.value && !capturing.value
  && (source.value.type !== 'iframe' || source.value.snapshotUrl));

function cancelPlayback() {
  cancelAnimationFrame(frameRequest);
  clearInterval(pictureProbe);
  clearTimeout(streamTimeout);
}

function releaseMedia() {
  const media = frame.value;
  if (media?.tagName === 'VIDEO') {
    media.pause();
    media.removeAttribute('src');
    media.load();
  } else if (media?.tagName === 'IMG' || media?.tagName === 'IFRAME') {
    media.removeAttribute('src');
  }
}

function onReady() {
  if (!visibleMedia.value) return;
  clearInterval(pictureProbe);
  clearTimeout(streamTimeout);
  ready.value = true;
}

function onError() {
  if (!props.connected) return;
  cancelPlayback();
  problem.value = true;
  ready.value = false;
}

watch(choices, list => {
  if (!list.some(item => item.id === selected.value)) selected.value = list[0].id;
}, { immediate: true });

// Refreshing the catalog can replace the source object without changing playback.
watch([() => props.connected, () => source.value.id, () => source.value.type, url, attempt], async (_, __, onCleanup) => {
  let cancelled = false;
  onCleanup(() => { cancelled = true; cancelPlayback(); });
  feedback.value = '';
  ready.value = false;
  problem.value = false;
  if (!props.connected) {
    if (props.compact) releaseMedia();
    return;
  }
  const type = source.value.type;
  if (type !== 'demo' && !url.value) { onError(); return; }
  await nextTick();
  if (cancelled) return;

  if (type === 'demo' && frame.value) {
    let lastFrame = performance.now();
    let seconds = 0;
    const rear = source.value.id === 'rear';
    const draw = now => {
      if (cancelled || !frame.value) return;
      const elapsed = now - lastFrame;
      if (elapsed >= 70) {
        seconds += Math.min(elapsed / 1000, .2) * (1 + Math.min(Math.abs(props.speed || 0), 1.2));
        renderWorkshop(frame.value, seconds, rear, !props.compact);
        lastFrame = now;
      }
      frameRequest = requestAnimationFrame(draw);
    };
    renderWorkshop(frame.value, 0, rear, !props.compact);
    onReady();
    frameRequest = requestAnimationFrame(draw);
  } else if (!ready.value) {
    streamTimeout = setTimeout(onError, 12_000);
    if (type === 'mjpeg') pictureProbe = setInterval(() => { if (frame.value?.naturalWidth) onReady(); }, 250);
  }
}, { immediate: true });

function downloadSnapshot(url, name) {
  const file = document.createElement('a');
  const label = name.replace(/[\\/:*?"<>|]/g, '-');
  const stamp = new Date().toISOString().replaceAll(':', '-');
  file.download = `${label}-${stamp}.png`;
  file.href = url;
  file.click();
  feedback.value = '抓拍已下载';
}

async function captureFrame() {
  const media = frame.value;
  if (!media || !availableSnapshot.value) return;
  const { label, type, snapshotUrl } = source.value;
  if (type === 'iframe') {
    const controller = captureRequest = new AbortController();
    capturing.value = true;
    feedback.value = '正在抓拍…';
    try {
      const response = await fetch(snapshotUrl, { signal: controller.signal, cache: 'no-store' });
      if (!response.ok || !response.headers.get('Content-Type')?.startsWith('image/png')) throw new Error('No frame');
      const image = await response.blob();
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(image);
      downloadSnapshot(url, label);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      if (!controller.signal.aborted) feedback.value = '抓拍失败，请确认相机正在播放后重试';
    } finally {
      capturing.value = false;
      captureRequest = undefined;
    }
    return;
  }
  const width = media.videoWidth || media.naturalWidth || media.width;
  const height = media.videoHeight || media.naturalHeight || media.height;
  if (!width || !height) return;
  const image = document.createElement('canvas');
  image.width = width;
  image.height = height;
  try {
    image.getContext('2d').drawImage(media, 0, 0);
    downloadSnapshot(image.toDataURL('image/png'), label);
  } catch { feedback.value = '当前视频源无法跨域抓拍'; }
}

async function toggleExpand() {
  if (expanded.value) {
    expanded.value = false;
    if (document.fullscreenElement === camera.value) await document.exitFullscreen().catch(() => {});
    return;
  }
  expanded.value = true;
  await camera.value?.requestFullscreen?.().catch(() => {});
}

function updateFullscreen() { expanded.value = document.fullscreenElement === camera.value; }
function onKey(event) { if (expanded.value && event.key === 'Escape') void toggleExpand(); }

onMounted(() => {
  document.addEventListener('fullscreenchange', updateFullscreen);
  document.addEventListener('keydown', onKey);
});
onBeforeUnmount(() => {
  cancelPlayback();
  captureRequest?.abort();
  if (props.compact) releaseMedia();
  document.removeEventListener('fullscreenchange', updateFullscreen);
  document.removeEventListener('keydown', onKey);
});
</script>

<template>
  <section ref="camera" class="camera-instrument" :class="{ compact, enlarged: expanded }" aria-label="机载相机">
    <header v-if="!compact" class="camera-title">
      <div><i class="camera-icon" aria-hidden="true" /><h2>机载相机</h2></div>
      <span class="signal-status" :class="{ ready, fault: problem }"><i aria-hidden="true" /><span>{{ state }}</span></span>
    </header>
    <span v-else class="camera-status-text" role="status">{{ state }}</span>

    <div class="camera-preview" :class="{ 'has-media': visibleMedia }">
      <template v-if="visibleMedia">
        <canvas v-if="source.type === 'demo'" ref="frame" :key="source.id" role="img" :aria-label="`${source.label}模拟画面`" />
        <video v-else-if="source.type === 'video'" ref="frame" :key="`${source.id}:${attempt}`" :src="url" autoplay muted playsinline controls :crossorigin="source.allowCapture ? 'anonymous' : null" @playing="onReady" @error="onError" />
        <img v-else-if="source.type === 'mjpeg'" ref="frame" :key="`${source.id}:${attempt}`" :src="url" :alt="source.label" :crossorigin="source.allowCapture ? 'anonymous' : null" @load="onReady" @error="onError">
        <iframe v-else ref="frame" :key="`${source.id}:${attempt}`" :src="url" :title="source.label" referrerpolicy="no-referrer" allow="autoplay; fullscreen" allowfullscreen @load="onReady" />
      </template>
      <div v-if="!ready" class="camera-standby" role="status">
        <div class="signal-icon" aria-hidden="true"><i /><i /><i /><i /></div>
        <strong>{{ problem ? '视频信号中断' : connected ? '等待相机画面' : '相机画面待接入' }}</strong>
        <button v-if="problem" class="camera-retry" type="button" @click="attempt++">重新连接</button>
      </div>
      <template v-if="!compact">
        <span class="view-corner top-left" aria-hidden="true" /><span class="view-corner top-right" aria-hidden="true" />
        <span class="view-corner bottom-left" aria-hidden="true" /><span class="view-corner bottom-right" aria-hidden="true" />
      </template>
    </div>
    <div class="camera-toolbar">
      <label class="source-selector"><span>视频源</span><select v-model="selected"><option v-for="item in choices" :key="item.id" :value="item.id">{{ item.label }}</option></select></label>
      <div class="camera-actions">
        <button type="button" :disabled="!availableSnapshot" aria-label="抓拍" title="抓拍" @click="captureFrame"><Camera :size="15" aria-hidden="true" /><span>抓拍</span></button>
        <slot name="preview-action" />
        <button v-if="!compact" type="button" :aria-label="expanded ? '退出全屏' : '放大'" :title="expanded ? '退出全屏' : '放大'" @click="toggleExpand"><component :is="expanded ? Minimize2 : Maximize2" :size="15" aria-hidden="true" /><span>{{ expanded ? '退出全屏' : '放大' }}</span></button>
      </div>
    </div>
    <p v-if="feedback" class="camera-feedback" role="status">{{ feedback }}</p>
  </section>
</template>

<style scoped>
.camera-instrument{
  --camera-panel:var(--panel,var(--bg-card,#101c2d));
  --camera-line:var(--line,var(--border-color,#232f41));
  --camera-ink:var(--text,var(--text-primary,#e6edf6));
  --camera-muted:var(--muted,var(--text-secondary,#91a1b3));
  --camera-accent:var(--accent,var(--accent-primary,#50cfeb));
  --camera-inset:var(--inset,var(--bg-secondary,#08111e));
  --camera-field:var(--field,var(--bg-elevated,#182435));
  --camera-field-line:var(--field-line,var(--border-strong,#344256));
  container-type:inline-size;min-width:0;border:1px solid var(--camera-line);border-radius:10px;background:var(--camera-panel);color:var(--camera-ink);overflow:hidden;
}
.camera-title{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:13px 15px;border-bottom:1px solid var(--camera-line)}
.camera-title>div{display:flex;align-items:center;gap:9px;min-width:0}
.camera-title h2{font-size:14px;line-height:1.2;font-weight:680;margin:0}
.camera-icon{display:inline-block;position:relative;width:14px;height:11px;border:1px solid var(--camera-muted);border-radius:2px}
.camera-icon::after{position:absolute;content:'';width:4px;height:6px;left:13px;top:1px;border:1px solid var(--camera-muted);border-radius:0 2px 2px 0}
.signal-status{display:flex;align-items:center;gap:6px;min-width:0;color:var(--camera-muted);font-size:12px;white-space:nowrap}
.signal-status>span{overflow:hidden;text-overflow:ellipsis}
.signal-status i{width:7px;height:7px;flex:none;display:inline-block;border:1px solid currentColor;border-radius:50%}
.signal-status.ready{color:var(--camera-accent)}
.signal-status.ready i,.signal-status.fault i{background:currentColor}
.signal-status.fault{color:var(--danger,#e38b79)}
.camera-status-text{position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap;clip-path:inset(50%)}
.camera-toolbar{display:flex;justify-content:space-between;align-items:center;gap:8px;min-width:0;padding:10px 12px}
.source-selector{display:flex;align-items:center;gap:7px;min-width:0;color:var(--camera-muted);font-size:12px}
.source-selector span{white-space:nowrap}
.source-selector select,.camera-actions button,.camera-actions :slotted(button),.camera-retry{font:inherit;color:var(--camera-ink);background:var(--camera-field);border:1px solid var(--camera-field-line);border-radius:5px;min-height:30px;padding:4px 7px}
.source-selector select{width:100%;max-width:130px;min-width:0}
.camera-actions{display:flex;align-items:center;gap:5px;flex:none}
.camera-actions button,.camera-actions :slotted(button),.camera-retry{font-size:12px;cursor:pointer;white-space:nowrap}
.camera-actions button,.camera-actions :slotted(button){display:inline-flex;gap:5px;align-items:center;justify-content:center}
.camera-actions button:hover:not(:disabled),.camera-actions :slotted(button:hover:not(:disabled)),.camera-retry:hover{border-color:var(--camera-accent)}
.camera-actions button:disabled{color:var(--camera-muted);opacity:.75;cursor:default}
.camera-preview{--preview-edge:var(--camera-inset);--preview-center:color-mix(in srgb,var(--preview-edge) 86%,var(--camera-accent));--preview-grid:color-mix(in srgb,var(--camera-muted) 12%,transparent);--preview-ink:var(--camera-ink);--preview-signal:var(--camera-accent);position:relative;display:grid;place-items:center;width:calc(100% - 24px);aspect-ratio:16/9;min-height:140px;overflow:hidden;margin:10px 12px 0;border:1px solid var(--camera-line);border-radius:6px;background:radial-gradient(ellipse at 50% 64%,var(--preview-center),var(--preview-edge) 83%)}
.camera-preview.has-media{--preview-edge:#0e161d;--preview-center:#182732;--preview-grid:#a7c1cf09;--preview-ink:#e6edf1;--preview-signal:#91abc0}
.camera-preview::before{position:absolute;content:'';inset:0;pointer-events:none;background:linear-gradient(0deg,var(--preview-grid) 1px,transparent 1px),linear-gradient(90deg,var(--preview-grid) 1px,transparent 1px);background-size:24px 24px}
.camera-preview canvas,.camera-preview video,.camera-preview img,.camera-preview iframe{position:absolute;inset:0;border:0;width:100%;height:100%;object-fit:contain}
.camera-standby{display:grid;justify-items:center;gap:8px;z-index:1;text-align:center;color:var(--preview-ink);font-size:13px}
.camera-standby strong{font-size:13px;font-weight:600}
.signal-icon{display:flex;gap:3px;align-items:end;height:19px}
.signal-icon i{display:inline-block;width:3px;background:var(--preview-signal);border-radius:1px;height:6px}
.signal-icon i:nth-child(2){height:10px;opacity:.85}.signal-icon i:nth-child(3){height:14px;opacity:.57}.signal-icon i:nth-child(4){height:18px;opacity:.43}
.view-corner{position:absolute;width:12px;height:12px;border-color:color-mix(in srgb,var(--preview-signal) 52%,transparent);border-style:solid;pointer-events:none}
.top-left{top:8px;left:8px;border-width:1px 0 0 1px}.top-right{top:8px;right:8px;border-width:1px 1px 0 0}
.bottom-left{bottom:8px;left:8px;border-width:0 0 1px 1px}.bottom-right{bottom:8px;right:8px;border-width:0 1px 1px 0}
.camera-feedback{margin:0 13px 11px;color:var(--camera-muted);font-size:12px}
.camera-instrument.enlarged{display:flex;flex-direction:column;position:fixed;inset:0;z-index:100;border-radius:0;width:100vw;height:100dvh}
.camera-instrument.enlarged .camera-preview{flex:1;aspect-ratio:auto}
@container (max-width: 260px){
  .camera-title{padding:10px 8px;gap:4px}.camera-title h2{font-size:13px}.camera-title>div{gap:7px}.signal-status{font-size:11px;gap:4px}.signal-status i{width:6px;height:6px}
  .camera-toolbar{padding:8px;gap:6px}.source-selector{flex:1}.source-selector select{max-width:none;padding-inline:5px}.camera-actions{gap:4px}.camera-actions button{width:29px;padding-inline:0}.camera-actions button span{display:none}
  .source-selector span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  .camera-preview{width:calc(100% - 16px);min-height:108px;margin:7px 8px 0}.view-corner{width:9px;height:9px}
}
.camera-instrument.compact{position:relative;border:0;border-radius:0;background:transparent;overflow:visible}
.compact .camera-preview{--preview-ink:var(--camera-ink);width:100%;min-height:0;margin:0;border-color:var(--border-strong,var(--camera-line));border-radius:var(--radius-sm,8px);background:transparent}
.compact .camera-preview::before{content:none}
.compact .camera-preview :is(canvas,video,img,iframe){opacity:var(--camera-preview-opacity,.8)}
.compact .camera-standby{gap:4px;padding:3px}
.compact .camera-standby strong{font-size:12px}
.compact .camera-toolbar{gap:5px;padding:4px 0 0}
.compact .source-selector{flex:1}
.compact .source-selector span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.compact .source-selector select,.compact .camera-actions button,.compact .camera-actions :slotted(button),.compact .camera-retry{min-height:25px;padding-block:1px}
.compact .source-selector select,
.compact .camera-actions button,
.compact .camera-actions :slotted(button) {
  background: transparent;
  border-color: var(--border-strong, var(--camera-line));
}
.compact .source-selector select:hover,
.compact .camera-actions button:hover:not(:disabled),
.compact .camera-actions :slotted(button:hover:not(:disabled)) {
  border-color: color-mix(in srgb, var(--camera-muted) 55%, transparent);
}
.compact .source-selector select:focus-visible,
.compact .camera-actions button:focus-visible,
.compact .camera-actions :slotted(button:focus-visible) {
  outline: 2px solid var(--camera-muted);
  outline-offset: 2px;
}
.compact .source-selector select{max-width:none}
.compact .camera-actions button,.compact .camera-actions :slotted(button){width:29px;padding-inline:0}
.compact .camera-actions button span{display:none}
.compact .camera-feedback{position:absolute;z-index:2;inset:auto 5px 34px;margin:0;padding:3px 5px;border:1px solid var(--camera-line);border-radius:4px;background:var(--camera-panel);pointer-events:none}
@container (max-width: 138px) {
  .compact .source-selector select { font-size: 11px; padding-inline: 2px; }
}
</style>
