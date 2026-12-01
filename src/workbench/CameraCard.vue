<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Camera, Maximize2, Minimize2 } from 'lucide-vue-next';
import { renderWorkshop } from './workbenchCameraScene.js';

const props = defineProps({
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
const availableSnapshot = computed(() => props.connected && ready.value && source.value.type !== 'iframe');

function cancelPlayback() {
  cancelAnimationFrame(frameRequest);
  clearInterval(pictureProbe);
  clearTimeout(streamTimeout);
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

watch(() => [props.connected, source.value.id, source.value.type, url.value, attempt.value], async (_, __, onCleanup) => {
  let cancelled = false;
  onCleanup(() => { cancelled = true; cancelPlayback(); });
  feedback.value = '';
  ready.value = false;
  problem.value = false;
  if (!props.connected) return;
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
        renderWorkshop(frame.value, seconds, rear);
        lastFrame = now;
      }
      frameRequest = requestAnimationFrame(draw);
    };
    renderWorkshop(frame.value, 0, rear);
    onReady();
    frameRequest = requestAnimationFrame(draw);
  } else {
    streamTimeout = setTimeout(onError, 12_000);
    if (type === 'mjpeg') pictureProbe = setInterval(() => { if (frame.value?.naturalWidth) onReady(); }, 250);
  }
}, { immediate: true });

function captureFrame() {
  const media = frame.value;
  if (!media || !availableSnapshot.value) return;
  const width = media.videoWidth || media.naturalWidth || media.width;
  const height = media.videoHeight || media.naturalHeight || media.height;
  if (!width || !height) return;
  const image = document.createElement('canvas');
  image.width = width;
  image.height = height;
  try {
    image.getContext('2d').drawImage(media, 0, 0);
    const file = document.createElement('a');
    const label = source.value.label.replace(/[\\/:*?"<>|]/g, '-');
    const stamp = new Date().toISOString().replaceAll(':', '-');
    file.download = `${label}-${stamp}.png`;
    file.href = image.toDataURL('image/png');
    file.click();
    feedback.value = '抓拍已下载';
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
  document.removeEventListener('fullscreenchange', updateFullscreen);
  document.removeEventListener('keydown', onKey);
});
</script>

<template>
  <section ref="camera" class="camera-instrument" :class="{ enlarged: expanded }" aria-label="机载相机">
    <header class="camera-title">
      <div><i class="camera-icon" aria-hidden="true" /><h2>机载相机</h2></div>
      <span class="signal-status" :class="{ ready, fault: problem }"><i aria-hidden="true" />{{ state }}</span>
    </header>

    <div class="camera-frame" :class="{ 'has-media': visibleMedia }">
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
      <span class="view-corner top-left" aria-hidden="true" /><span class="view-corner top-right" aria-hidden="true" />
      <span class="view-corner bottom-left" aria-hidden="true" /><span class="view-corner bottom-right" aria-hidden="true" />
    </div>
    <div class="camera-toolbar">
      <label class="source-selector"><span>视频源</span><select v-model="selected"><option v-for="item in choices" :key="item.id" :value="item.id">{{ item.label }}</option></select></label>
      <div class="camera-actions">
        <button type="button" :disabled="!availableSnapshot" aria-label="抓拍" title="抓拍" @click="captureFrame"><Camera :size="15" aria-hidden="true" /><span>抓拍</span></button>
        <button type="button" :aria-label="expanded ? '退出全屏' : '放大'" :title="expanded ? '退出全屏' : '放大'" @click="toggleExpand"><component :is="expanded ? Minimize2 : Maximize2" :size="15" aria-hidden="true" /><span>{{ expanded ? '退出全屏' : '放大' }}</span></button>
      </div>
    </div>
    <p v-if="feedback" class="camera-feedback" role="status">{{ feedback }}</p>
  </section>
</template>

<style scoped>
.camera-instrument{container-type:inline-size;min-width:0;border:1px solid var(--line,#232f41);border-radius:10px;background:var(--panel,#101c2d);color:var(--text,#e6edf6);overflow:hidden}
.camera-title{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:13px 15px;border-bottom:1px solid var(--line,#232f41)}
.camera-title>div{display:flex;align-items:center;gap:9px;min-width:0}
.camera-title h2{font-size:14px;line-height:1.2;font-weight:680;margin:0}
.camera-icon{display:inline-block;position:relative;width:14px;height:11px;border:1px solid var(--muted,#91a1b3);border-radius:2px}
.camera-icon::after{position:absolute;content:'';width:4px;height:6px;left:13px;top:1px;border:1px solid var(--muted,#91a1b3);border-radius:0 2px 2px 0}
.signal-status{display:flex;align-items:center;gap:6px;color:var(--muted,#91a1b3);font-size:12px;white-space:nowrap}
.signal-status i{width:7px;height:7px;display:inline-block;border:1px solid currentColor;border-radius:50%}
.signal-status.ready{color:var(--accent,#50cfeb)}
.signal-status.ready i,.signal-status.fault i{background:currentColor}
.signal-status.fault{color:var(--danger,#e38b79)}
.camera-toolbar{display:flex;justify-content:space-between;align-items:center;gap:8px;min-width:0;padding:10px 12px}
.source-selector{display:flex;align-items:center;gap:7px;min-width:0;color:var(--muted,#91a1b3);font-size:12px}
.source-selector span{white-space:nowrap}
.source-selector select,.camera-actions button,.camera-retry{font:inherit;color:var(--text,#e6edf6);background:var(--field,#182435);border:1px solid var(--field-line,#344256);border-radius:5px;min-height:30px;padding:4px 7px}
.source-selector select{width:100%;max-width:130px;min-width:0}
.camera-actions{display:flex;align-items:center;gap:5px;flex:none}
.camera-actions button,.camera-retry{font-size:12px;cursor:pointer;white-space:nowrap}
.camera-actions button{display:inline-flex;gap:5px;align-items:center;justify-content:center}
.camera-actions button:hover:not(:disabled),.camera-retry:hover{border-color:var(--accent,#50cfeb)}
.camera-actions button:disabled{color:var(--muted,#91a1b3);opacity:.75;cursor:default}
.camera-frame{--preview-edge:var(--inset,#08111e);--preview-center:color-mix(in srgb,var(--preview-edge) 86%,var(--accent,#50cfeb));--preview-grid:color-mix(in srgb,var(--muted,#91a1b3) 12%,transparent);--preview-ink:var(--text,#e6edf6);--preview-signal:var(--accent,#50cfeb);position:relative;display:grid;place-items:center;width:calc(100% - 24px);aspect-ratio:16/9;min-height:140px;overflow:hidden;margin:10px 12px 0;border:1px solid var(--line,#232f41);border-radius:6px;background:radial-gradient(ellipse at 50% 64%,var(--preview-center),var(--preview-edge) 83%)}
.camera-frame.has-media{--preview-edge:#0e161d;--preview-center:#182732;--preview-grid:#a7c1cf09;--preview-ink:#e6edf1;--preview-signal:#91abc0}
.camera-frame::before{position:absolute;content:'';inset:0;pointer-events:none;background:linear-gradient(0deg,var(--preview-grid) 1px,transparent 1px),linear-gradient(90deg,var(--preview-grid) 1px,transparent 1px);background-size:24px 24px}
.camera-frame canvas,.camera-frame video,.camera-frame img,.camera-frame iframe{position:absolute;inset:0;border:0;width:100%;height:100%;object-fit:contain}
.camera-standby{display:grid;justify-items:center;gap:8px;z-index:1;text-align:center;color:var(--preview-ink);font-size:13px}
.camera-standby strong{font-size:13px;font-weight:600}
.signal-icon{display:flex;gap:3px;align-items:end;height:19px}
.signal-icon i{display:inline-block;width:3px;background:var(--preview-signal);border-radius:1px;height:6px}
.signal-icon i:nth-child(2){height:10px;opacity:.85}.signal-icon i:nth-child(3){height:14px;opacity:.57}.signal-icon i:nth-child(4){height:18px;opacity:.43}
.view-corner{position:absolute;width:12px;height:12px;border-color:color-mix(in srgb,var(--preview-signal) 52%,transparent);border-style:solid;pointer-events:none}
.top-left{top:8px;left:8px;border-width:1px 0 0 1px}.top-right{top:8px;right:8px;border-width:1px 1px 0 0}
.bottom-left{bottom:8px;left:8px;border-width:0 0 1px 1px}.bottom-right{bottom:8px;right:8px;border-width:0 1px 1px 0}
.camera-feedback{margin:0 13px 11px;color:var(--muted,#91a1b3);font-size:12px}
.camera-instrument.enlarged{display:flex;flex-direction:column;position:fixed;inset:0;z-index:100;border-radius:0;width:100vw;height:100dvh}
.camera-instrument.enlarged .camera-frame{flex:1;aspect-ratio:auto}
@container (max-width: 260px){
  .camera-title{padding:10px 8px;gap:4px}.camera-title h2{font-size:13px}.camera-title>div{gap:7px}.signal-status{font-size:11px;gap:4px}.signal-status i{width:6px;height:6px}
  .camera-toolbar{padding:8px;gap:6px}.source-selector{flex:1}.source-selector select{max-width:none;padding-inline:5px}.camera-actions{gap:4px}.camera-actions button{width:29px;padding-inline:0}.camera-actions button span{display:none}
  .source-selector span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  .camera-frame{width:calc(100% - 16px);min-height:108px;margin:7px 8px 0}.view-corner{width:9px;height:9px}
}
</style>
