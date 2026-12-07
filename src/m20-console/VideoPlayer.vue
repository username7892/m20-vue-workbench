<script setup lang="ts">
import { computed,onBeforeUnmount,ref,watch } from 'vue'
import type { VideoSource } from './video'
import { playbackUrl } from './videoWall'
import { validateMediaUrl } from './videoProfiles'
import { needsDetectionPreview,startDetectionPreview } from './detectionPreview'
const props=defineProps<{source?:VideoSource;enabled:boolean;stale:boolean;windowId:number}>()
const failed=ref(false)
const image=ref<HTMLImageElement|null>(null)
const resource=ref(0)
const playerUrl=computed(()=>playbackUrl(props.source))
const previewRequired=computed(()=>needsDetectionPreview(props.source))
const previewReady=ref(true),previewMessage=ref(''),previewCharging=ref(false)
let previewLease:ReturnType<typeof startDetectionPreview>|undefined
function releasePreview(){previewLease?.release();previewLease=undefined}
function updatePreview(){
  releasePreview();previewCharging.value=false;previewReady.value=!previewRequired.value;previewMessage.value='正在启动识别…'
  if(props.enabled&&!props.stale&&playerUrl.value&&!validateMediaUrl(props.source?.url||'')&&previewRequired.value){
    previewLease=startDetectionPreview(state=>{previewReady.value=state.ready;previewMessage.value=state.message;previewCharging.value=state.charging===true})
  }
}
watch([()=>props.enabled,()=>props.stale,playerUrl,()=>props.source?.id],updatePreview,{immediate:true})
function sourceChanged(){
  if(props.enabled&&previewRequired.value){previewReady.value=false;if(!previewCharging.value)previewMessage.value='正在切换检测输入…';previewLease?.refresh()}
}
window.addEventListener('m20-preview-source-changed',sourceChanged)
onBeforeUnmount(()=>{releasePreview();window.removeEventListener('m20-preview-source-changed',sourceChanged)})
function releaseImage(){const old=image.value;image.value=null;old?.removeAttribute('src')}
function imageError(event:Event){if(event.target===image.value)failed.value=true}
watch([()=>props.enabled,()=>props.stale,playerUrl],()=>{releaseImage();resource.value++;failed.value=false},{flush:'sync'})
onBeforeUnmount(releaseImage)
const hint=computed(()=>props.stale?'API 默认配置已陈旧，等待刷新':props.source?.url?validateMediaUrl(props.source.url):'尚无可用播放地址，请选择或配置视频源')
</script>
<template>
  <div class="window-player">
    <img v-if="enabled&&!stale&&playerUrl&&!failed&&previewReady&&source?.kind==='mjpeg'" :key="resource" ref="image" :src="playerUrl" :alt="`窗口${windowId} ${source.name}`" @error="imageError">
    <iframe v-else-if="enabled&&!stale&&playerUrl&&!failed&&previewReady&&source?.kind==='frame'" :key="resource" :src="playerUrl" :title="`窗口${windowId} 摄像头视频播放器`" allow="autoplay; fullscreen" sandbox="allow-scripts allow-same-origin allow-presentation" referrerpolicy="no-referrer"></iframe>
    <div v-else class="window-empty"><strong>{{failed?'MJPEG 连接失败':!enabled?'视频已关闭':previewRequired&&previewCharging?'充电中，不进行识别':previewRequired&&!previewReady?'正在准备检测画面':hint?'等待视频配置':'等待播放'}}</strong><small>{{failed?'请检查媒体服务与网络':enabled&&previewRequired&&previewCharging?'结束充电后按当前窗口状态恢复识别。':enabled&&previewRequired&&!previewReady?previewMessage:hint||'打开窗口后静音播放'}}</small><button v-if="failed" type="button" :data-testid="`video-retry-${windowId}`" @click.stop="failed=false">重试连接</button></div>
  </div>
</template>
<style scoped>
.window-player{position:relative;width:100%;height:100%;min-height:0;background:var(--ui-frame,#090e14)}.window-player>iframe,.window-player>img{display:block;width:100%;height:100%;border:0;object-fit:contain}.window-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;text-align:center;width:100%;height:100%;padding:12px;color:var(--ui-muted);overflow:auto}.window-empty strong{font-size:15px}.window-empty small{font-size:12px;max-width:380px;overflow-wrap:anywhere}.window-empty button{min-height:44px}
</style>
