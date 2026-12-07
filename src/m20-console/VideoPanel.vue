<script setup lang="ts">
import { computed,inject,reactive,ref,watch,onMounted,onUnmounted } from 'vue'
import { consoleKey } from './store'
import { videoSources,type VideoSource } from './video'
import { emptyProfiles,readProfiles,resolveProfile,saveProfiles,validateMediaUrl,type VideoRoute } from './videoProfiles'
import { readVideoWall,saveVideoWall,type WindowCount } from './videoWall'
import VideoPlayer from './VideoPlayer.vue'
import { needsDetectionPreview } from './detectionPreview'
import { readDetectedSource,writeDetectedSource,type DetectedSource } from './detectionSource'

const store=inject(consoleKey)!
const props = defineProps<{mapVisible?:boolean;videoAvailable:boolean}>()
const emit=defineEmits<{workspace:['video'|'map']}>()
const restored=readProfiles(),wallRestored=readVideoWall()
const profiles=ref(restored.profiles),route=ref<VideoRoute>(restored.route)
const count=ref<WindowCount>(wallRestored.count),selected=ref(wallRestored.selected)
const windows=reactive(wallRestored.windows)
const editing=ref(false),error=ref(restored.error),preferenceError=ref(wallRestored.error),message=ref('')
const draft=ref(emptyProfiles().local),editingSources=ref<VideoSource[]>([])
const defaults=computed(()=>videoSources(store.video.data,store.detections.data))
const sources=computed(()=>resolveProfile(defaults.value,profiles.value,route.value))
const visibleWindows=computed(()=>windows.slice(0,count.value))
const selectedWindow=computed(()=>windows[selected.value]!)
const selectedCamera=computed({get:()=>selectedWindow.value.sourceId,set:(id:string)=>{selectedWindow.value.sourceId=id;persist()}})
const sourceFor=(id:string)=>sources.value.find(source=>source.id===id)
const camera=computed(()=>sourceFor(selectedCamera.value))
// "检测源" 框: 当前窗口选中 "检测叠加 WebRTC" 时出现, 对应 /m20/detected_select (L0 最高优先级)
const showDetectedSource=computed(()=>props.videoAvailable&&!props.mapVisible&&!!camera.value&&camera.value.group==='detections'&&camera.value.id.startsWith('detected:'))
const taskSourceLocked=ref(false)
const detectedSource=ref<DetectedSource>('auto'),detectedBusy=ref(false),detectedError=ref(''),detectedMessage=ref('')
async function loadDetectedSource(){try{const value=await readDetectedSource();const changed=detectedSource.value!==value.camera;detectedSource.value=value.camera;taskSourceLocked.value=!!value.taskSourceLocked;if(changed)window.dispatchEvent(new Event('m20-preview-source-changed'));detectedError.value=''}catch(e){detectedError.value=e instanceof Error?e.message:String(e)}}
async function applyDetectedSource(){
  detectedBusy.value=true;detectedError.value='';detectedMessage.value=''
  try{await writeDetectedSource(detectedSource.value);window.dispatchEvent(new Event('m20-preview-source-changed'));detectedMessage.value=detectedSource.value==='auto'?'已释放检测源锁定，交回自动仲裁':'检测源已下发，画面约 2-3 秒后切换'}
  catch(e){detectedError.value=e instanceof Error?e.message:String(e)}
  finally{detectedBusy.value=false}
}
watch(showDetectedSource,shown=>{if(shown){detectedMessage.value='';void loadDetectedSource()}},{immediate:true})
watch(() => props.videoAvailable, () => { for (const window of windows) window.open = false })
let detectedPoll:ReturnType<typeof setInterval>|undefined
onMounted(()=>{detectedPoll=setInterval(()=>{if(showDetectedSource.value&&!detectedBusy.value)void loadDetectedSource()},2000)})
onUnmounted(()=>{if(detectedPoll)clearInterval(detectedPoll)})
const inherited=(id:string)=>route.value==='local'&&!profiles.value.local[id]
const sourceStale=(id:string)=>{
  const group=sourceFor(id)?.group
  if(group==='local-yolo'||!inherited(id))return false
  return group==='detections'?store.detections.stale:store.video.stale
}
const urlError=computed(()=>camera.value?.url?validateMediaUrl(camera.value.url):route.value==='server'?'服务器播放地址尚未配置，请先编辑并保存':'此视频源没有播放地址，请编辑配置或刷新 API 默认值')
const canOpen=computed(()=>!!camera.value?.url&&!urlError.value&&!sourceStale(selectedCamera.value)&&!editing.value)
function persist(){try{saveVideoWall({count:count.value,selected:selected.value,windows});preferenceError.value=''}catch(e){preferenceError.value=e instanceof Error?e.message:'多屏偏好未保存'}}
function setCount(value:WindowCount){count.value=value;if(selected.value>=value)selected.value=0;persist()}
function selectWindow(index:number){selected.value=index;persist()}
function close(){selectedWindow.value.open=false}
function open(){selectedWindow.value.open=true}
function all(opened:boolean){for(let i=0;i<(opened?count.value:4);i++)windows[i]!.open=opened}
function edit(){editing.value=true;message.value='';editingSources.value=sources.value;draft.value=Object.fromEntries(sources.value.map(s=>[s.id,{url:profiles.value[route.value][s.id]?.url||'',kind:s.kind}]))}
function save(){
  error.value='';message.value=''
  const settings=Object.fromEntries(Object.entries(draft.value).filter(([,s])=>s.url.trim()).map(([id,s])=>[id,{url:s.url.trim(),kind:s.kind}]))
  const updated={...profiles.value,[route.value]:settings}
  try{saveProfiles(updated,undefined,route.value);profiles.value=updated;editing.value=false;message.value='已保存到当前浏览器；其他浏览器和后端配置未改变'}
  catch(e){error.value=e instanceof Error?e.message:'配置保存失败'}
}
watch(route,()=>{
  error.value='';message.value='';if(editing.value)edit()
  try{saveProfiles(profiles.value,undefined,route.value)}catch(e){error.value=e instanceof Error?e.message:'线路选择未保存，刷新后可能恢复原线路'}
},{flush:'sync'})
watch(sources,items=>{
  const used=new Set(windows.map(s=>s.sourceId).filter(Boolean))
  for(const slot of windows)if(!slot.sourceId){const source=items.find(s=>s.url&&!validateMediaUrl(s.url)&&!used.has(s.id));if(source){slot.sourceId=source.id;used.add(source.id)}}
},{immediate:true,flush:'sync'})
</script>

<template>
  <!-- 1105 handoff: framed windows, compact header, bottom grouped controls.
       Existing theme tokens and real API state retained; no demo business state. -->
  <section class="video-cockpit" :class="{'show-main-map':mapVisible,'map-only':!videoAvailable}" :aria-label="videoAvailable?'视频驾驶台':'地图驾驶台'">
    <aside v-if="videoAvailable" class="source-panel" aria-label="视频源">
      <div class="panel-title"><h2>播放设置</h2><span class="tag">{{count}} 屏</span></div>
      <p v-if="error" class="notice error" role="alert">{{error}}</p><p v-if="preferenceError" class="notice warning" role="status">{{preferenceError}}</p><p v-if="message" class="notice success" role="status">{{message}}</p>
      <div class="video-controls"><label class="field">视频线路<select v-model="route" data-testid="video-profile"><option value="local">本地 · 局域网</option><option value="server">服务器 · 已部署媒体服务</option></select></label><button data-testid="video-edit" @click="edit">编辑地址</button></div>
      <form v-if="editing" class="video-settings" aria-label="编辑视频地址" @submit.prevent="save">
        <header class="drawer-heading"><h2>视频地址 · {{route==='local'?'本地':'服务器'}}</h2><button type="button" aria-label="关闭地址编辑" @click="editing=false">✕</button></header>
        <p class="hint">仅保存到此浏览器，不改变后端。填写 WebRTC 播放页或 MJPEG URL；不支持 RTSP、账号密码或令牌。编辑期间暂停播放器，关闭编辑后恢复未手动关闭的窗口。</p>
        <p class="hint">{{route==='local'?'留空继承该源的 API 默认地址。':'留空表示不启用该服务器视频源。'}}切换线路将放弃未保存编辑。</p>
        <div v-for="source in editingSources" :key="source.id" class="video-setting-row"><label class="field">{{source.name}}<input v-model="draft[source.id]!.url" :data-testid="`url-${source.id}`" type="text" autocomplete="off" spellcheck="false" placeholder="https://media.example/player"></label><label class="field">播放协议<select v-model="draft[source.id]!.kind" :data-testid="`kind-${source.id}`"><option value="frame">WebRTC 播放器页面 URL</option><option value="mjpeg">MJPEG 图像流 URL</option></select></label></div>
        <div class="button-row"><button class="primary" data-testid="video-save" type="submit">保存到此浏览器</button><button type="button" @click="editing=false;error=''">取消编辑</button></div>
      </form>
      <p v-if="route==='local'&&store.video.error" class="error-text">API 视频配置：{{store.video.error}}</p><p v-if="route==='local'&&store.detections.error" class="error-text">API 检测视频配置：{{store.detections.error}}</p>
      <h3 class="selected-window-title">窗口 {{selected+1}}</h3><p class="hint">{{camera?.name||'未选视频源'}}<br>{{camera?.kind==='mjpeg'?'MJPEG 图像流':'WebRTC 播放页面'}} · {{inherited(selectedCamera)?'API 默认':'浏览器配置'}}</p>
      <p v-if="sourceStale(selectedCamera)" class="warning">所选 API 默认配置已陈旧，请刷新后使用。</p><p v-if="urlError" class="error-text">{{urlError}}</p>
      <p v-if="needsDetectionPreview(camera)" class="hint" data-testid="front-preview-policy">统一检测预览：可选前摄、后摄或微光；预览开关和输入切换不影响巡检识别。</p>
      <div v-if="showDetectedSource" class="detected-source" data-testid="detected-source">
        <label class="field">检测源<select v-model="detectedSource" data-testid="detected-select" :disabled="detectedBusy||taskSourceLocked" @change="applyDetectedSource"><option value="auto">自动 · 跟随场景</option><option value="front">前摄</option><option value="rear">后摄</option><option value="lowlight">微光</option></select></label>
        <span v-if="taskSourceLocked" class="hint">任务点执行中，检测源固定为前摄。</span><span class="hint">前摄、后摄和微光共用此检测叠加窗口。执行“多人检测”或“转圈找人并靠近”任务时自动固定前摄，任务结束后恢复原选择；充电中暂停识别。</span>
        <span v-if="detectedError" class="error-text" role="alert">{{detectedError}}</span>
        <span v-else-if="detectedMessage" class="hint" role="status">{{detectedMessage}}</span>
      </div>
      <div class="video-controls"><button class="primary" data-testid="video-open" :disabled="!canOpen||selectedWindow.open" @click="open">打开选中窗口</button><button class="danger" data-testid="video-close" :disabled="!selectedWindow.open" @click="close">关闭选中窗口</button></div>
      <p class="hint">打开窗口后静音播放。播放器出现不代表视频实时在线。</p><details class="player-help"><summary>黑屏 / 无画面？</summary><p class="hint">检查媒体服务、网络、证书及嵌入权限。跨域播放器内部状态不可读取；若浏览器阻止自动播放，请在播放器内点击播放。四屏会增加带宽与解码负担。</p></details>
    </aside>
    <div class="video-frame">
      <header v-if="videoAvailable" class="wall-heading"><strong>{{mapVisible?'地图工作区':'现场视频'}}</strong><span>窗口 {{selected+1}} · {{count}} 屏</span><div><button type="button" data-testid="video-all-open" :disabled="editing" @click="all(true)">全部打开</button><button type="button" data-testid="video-all-close" @click="all(false)">全部关闭</button></div></header>
      <div class="wall-stage">
        <div v-if="videoAvailable && !mapVisible" class="video-grid" :data-count="count">
          <article v-for="(slot,index) in visibleWindows" :key="index" class="video-window" :class="{selected:index===selected}" :data-testid="`video-window-${index+1}`" :aria-label="`视频窗口 ${index+1}`" @click="selectWindow(index)">
            <header class="window-heading"><button type="button" :aria-pressed="index===selected" :data-testid="`video-pick-${index+1}`" @click.stop="selectWindow(index)">窗口 {{index+1}}</button><span>{{sourceFor(slot.sourceId)?.name||'未选视频源'}}</span><button type="button" :disabled="!slot.open&&!sourceFor(slot.sourceId)?.url" :aria-label="`${slot.open?'关闭':'打开'}窗口${index+1}`" @click.stop="slot.open=!slot.open">{{slot.open?'关闭':'打开'}}</button></header>
            <div class="window-body"><VideoPlayer :key="`${index}:${route}:${slot.sourceId}:${sourceFor(slot.sourceId)?.url}:${sourceFor(slot.sourceId)?.kind}`" :source="sourceFor(slot.sourceId)" :window-id="index+1" :enabled="slot.open&&!editing" :stale="sourceStale(slot.sourceId)"/><button v-if="index!==selected" class="window-select-layer" type="button" :aria-label="`选中窗口${index+1}`" @click.stop="selectWindow(index)"></button></div>
          </article>
        </div>
        <div v-show="mapVisible" class="main-map-layer"><slot/></div>
      </div>
      <nav v-if="videoAvailable" class="video-toolbar" aria-label="画面布局与视频源">
        <div class="wall-control-group"><button type="button" data-testid="main-video" :aria-pressed="!mapVisible" @click="emit('workspace','video')">视频</button><button type="button" data-testid="main-map" :aria-pressed="!!mapVisible" @click="emit('workspace','map')">地图 / 重定位</button></div>
        <div class="wall-control-group"><button v-for="n in ([1,2,4] as const)" :key="n" type="button" :data-testid="`video-layout-${n}`" :disabled="mapVisible" :aria-pressed="count===n" @click="setCount(n)">{{n===1?'单屏':n===2?'双屏':'四屏'}}</button></div>
        <label class="wall-source-picker">窗口 {{selected+1}} 视频源<select v-model="selectedCamera" data-testid="video-select"><option value="" disabled>选择视频源</option><option v-for="item in sources" :key="item.id" :value="item.id">{{item.name}}</option><option v-if="selectedCamera&&!camera" :value="selectedCamera">{{selectedCamera}} · 源已移除</option></select></label>
      </nav>
    </div>
  </section>
</template>

<style scoped>
.video-cockpit.map-only { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }
.video-cockpit{position:relative;min-height:0}.video-frame{display:flex;flex-direction:column;min-width:0;min-height:0}.wall-heading{display:flex;align-items:center;gap:12px;min-height:48px;flex-shrink:0;padding:4px 10px;background:var(--ui-surface);border-bottom:1px solid var(--ui-line);color:var(--ui-text);font-size:13px}.wall-heading>span{color:var(--ui-muted);font-size:12px}.wall-heading>div{margin-left:auto;display:flex;gap:6px}.wall-heading button,.video-toolbar button,.window-heading button{min-height:44px;padding:5px 10px;font-size:12px;border-radius:3px}.wall-stage{position:relative;flex:1;min-height:0}.video-grid{display:grid;grid-template-columns:1fr;grid-template-rows:1fr;gap:6px;padding:6px;width:100%;height:100%;min-height:0}.video-grid[data-count="2"]{grid-template-columns:repeat(2,minmax(0,1fr))}.video-grid[data-count="4"]{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:repeat(2,minmax(0,1fr))}.video-window{display:flex;flex-direction:column;min-width:0;min-height:0;border:1px solid var(--ui-line);background:var(--ui-frame)}.video-window.selected{border:2px solid var(--ui-accent)}.window-heading{display:flex;align-items:center;min-height:44px;flex-shrink:0;background:var(--ui-surface);border-bottom:1px solid var(--ui-line);gap:6px;color:var(--ui-text)}.window-heading>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--ui-muted);flex:1}.window-heading button{border:0;background:transparent;flex-shrink:0}.window-body{flex:1;min-height:0}.wall-stage>.main-map-layer{position:absolute;inset:0;z-index:2;width:100%;height:100%;background:var(--ui-bg)}.show-main-map .video-grid{visibility:hidden;pointer-events:none}.video-toolbar{display:flex;align-items:center;gap:10px;min-height:74px;flex-shrink:0;padding:8px 10px;margin:0;background:var(--ui-surface);border-top:1px solid var(--ui-line);overflow-x:auto;white-space:nowrap}.wall-control-group{display:flex;align-items:center;gap:4px;padding-right:10px;border-right:1px solid var(--ui-line);flex-shrink:0}.video-toolbar button[aria-pressed=true],.window-heading button[aria-pressed=true]{color:var(--ui-accent);background:var(--ui-selected);border-color:var(--ui-accent)}.wall-source-picker{display:flex;align-items:center;gap:8px;color:var(--ui-muted);font-size:12px;min-width:250px;flex:1}.wall-source-picker select{min-height:44px;font-size:12px;min-width:190px;max-width:330px}.selected-window-title{font-size:14px;margin:20px 0 6px}.source-panel .video-controls button{min-height:44px}.video-settings{z-index:20}.source-panel .hint{font-size:12px}
.video-frame{align-items:stretch;justify-content:flex-start}.wall-stage{width:100%}.window-body{position:relative}.window-select-layer,.window-select-layer:hover{position:absolute;inset:0;width:100%;height:100%;border:0;background:transparent!important;border-radius:0;cursor:pointer}.window-select-layer:focus-visible{outline-offset:-4px}
.detected-source{display:grid;gap:8px;margin:0 0 14px;padding:12px;border:1px solid var(--ui-line);border-radius:4px;background:var(--ui-surface)}
.detected-source .field{margin:0}
.detected-source .hint{font-size:11px;line-height:1.6}
@media(max-width:900px){.wall-heading{gap:6px}.wall-heading>span{display:none}.wall-control-group{padding-right:6px}.video-toolbar{gap:6px}.wall-source-picker{flex-direction:column;align-items:flex-start;gap:2px;min-width:190px}.wall-source-picker select{padding:6px;max-width:220px}.window-heading{gap:2px}.window-heading button{padding:4px 6px}}
@media(max-width:600px){.video-cockpit{grid-template-rows:minmax(260px,1fr) 210px}.video-toolbar{min-height:70px}.wall-heading strong{font-size:12px}.wall-heading button{padding:4px 6px}.window-heading>span{display:none}.window-heading button:last-child{margin-left:auto}}
</style>
