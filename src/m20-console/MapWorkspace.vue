<script setup lang="ts">
import { telemetryIssue } from './deviceDiagnostics'
import { computed, inject, reactive, ref, shallowRef, useId, watch, onBeforeUnmount, onDeactivated, onUnmounted } from 'vue'
import { consoleKey } from './store'
import { clientToMap, mapSignature, pixelToWorld, poseFromDrag, validMap, fullViewport,zoomViewport,panViewport,type MapViewport,type MapPoint } from './mapPose'
import { worldToPixel } from './polling'
import { selectedReading, type GridState, type MapReading } from './mapReadings'
import { routeEditorKey } from './routeEditor'
import type { MapMetadata, Point } from './types'
import { readMapGrid } from './readMapAssets'
import { rasterCanvas } from '../workbench/map/rasterCanvas.js'

const props=defineProps<{
  routeMode: boolean
  now?: number
  activeReading?: MapReading
  selectedReading?: MapReading
  getActiveReading?: () => MapReading
  refreshReadings?: () => Promise<void>
}>()
const emit = defineEmits<{ gridState: [state: GridState] }>()
const store=inject(consoleKey)!
const routeEditor=inject(routeEditorKey,null)
const routePicking=computed(()=>props.routeMode&&!!routeEditor?.state.adding)
const canvas=ref<SVGSVGElement>()
const probe=ref<HTMLImageElement>()
const layer=ref<SVGImageElement>()
const probeReady=ref(false),layerReady=ref(false),imageError=ref('')
const imageReady=computed(()=>!imageError.value&&probeReady.value&&(props.routeMode||layerReady.value))
const imageRun=ref(0), editing=ref(false), hint=ref(''), checkingPose=ref(false), poseIssue=ref('')
let mounted=true
onBeforeUnmount(()=>{mounted=false})
onDeactivated(()=>{mounted=false})
const form=reactive({x:'',y:'',z:'0',yaw:''})
const markerId=useId()
const relocationReasonId=useId()
const routeMapKey=computed(()=>props.routeMode && routeEditor?.hasMap.value ? routeEditor.state.mapKey : '')
const routeMap=shallowRef<{ metadata: MapMetadata; url: string } | null>(null)
const routeMapError=ref('')
const routeRevision=computed(()=>routeEditor?.catalog.value?.revisions?.[routeMapKey.value] ?? '')
watch([routeMapKey,routeRevision], async ([key,revision], _, onCleanup) => {
  if (routeEditor && props.routeMode) routeEditor.preview.map=null
  routeMap.value=null
  routeMapError.value=''
  if(!key)return
  const controller=new AbortController()
  onCleanup(()=>controller.abort())
  try {
    const {map: grid,raster}=await readMapGrid(key,controller.signal)
    controller.signal.throwIfAborted()
    const metadata={width:grid.widthCells,height:grid.heightCells,resolution:grid.resolution,originX:grid.originX,originY:grid.originY,originYaw:grid.originYaw}
    if(!validMap(metadata))throw new Error('106 地图栅格坐标无效')
    const canvas=rasterCanvas(metadata.width,metadata.height)
    const context=canvas.getContext('2d')!
    const image=context.createImageData(metadata.width,metadata.height)
    for(let i=0;i<raster.length;i++){
      const shade=raster[i]!
      const offset=i*4
      image.data[offset]=image.data[offset+1]=image.data[offset+2]=shade
      image.data[offset+3]=255
    }
    context.putImageData(image,0,0)
    routeMap.value={metadata,url:canvas.toDataURL('image/png')}
    if(routeEditor) Object.assign(routeEditor.preview,{key,revision,map:grid})
  }catch(error){
    if(!controller.signal.aborted)routeMapError.value=error instanceof Error?error.message:String(error)
  }
},{immediate:true})
const selectedId=computed(()=>props.routeMode ? '' : props.selectedReading?.id || '')
// The selected row and metadata arrive separately. Only promote a pair after the
// full poll ends. A manual readback can invalidate the list mid-poll.
let listVersion=store.maps.version
const settled=shallowRef<{signature:string; version:number}|null>(null)
watch(()=>store.refreshing,refreshing=>{
  if(props.routeMode)return
  if(refreshing){listVersion=store.maps.version;return}
  const {id}=selectedReading(store.maps)
  settled.value=id&&listVersion===store.maps.version&&validMap(store.map.data)
    ? {signature:mapSignature(store.map.data,id),version:listVersion} : null
},{immediate:true,flush:'sync'})
const metadataIssue=computed(()=>{
  if(props.routeMode)return ''
  const data=store.map
  if(data.loading)return '正在读取栅格元数据…'
  if(data.error)return '栅格元数据读取失败 · '+data.error
  if(data.stale||data.data?.stale||!data.updatedAt||(props.now??Date.now())-data.updatedAt>=15000)return '栅格元数据已过期，请刷新核对'
  return validMap(data.data)?'':'栅格元数据无效，请刷新核对'
})
const map=computed(()=>{
  if(props.routeMode)return routeMap.value?.metadata??null
  if(!selectedId.value||metadataIssue.value||settled.value?.version!==store.maps.version)return null
  return settled.value.signature===mapSignature(store.map.data,selectedId.value)?store.map.data:null
})
const viewport=ref<MapViewport>(map.value?fullViewport(map.value):{x:0,y:0,width:1,height:1})
const panMode=ref(false),gestureActive=ref(false)
const canvasSize=ref({width:600,height:400})
const markerUnit=computed(()=>Math.max(viewport.value.width/canvasSize.value.width,viewport.value.height/canvasSize.value.height))
let resizeObserver:ResizeObserver|undefined
function measure(){const box=canvas.value?.getBoundingClientRect?.();if(box&&box.width>0&&box.height>0)canvasSize.value={width:box.width,height:box.height}}
watch(canvas,element=>{resizeObserver?.disconnect();measure();if(typeof ResizeObserver!=='undefined'&&element){resizeObserver=new ResizeObserver(measure);resizeObserver.observe(element)}},{flush:'post'})
onUnmounted(()=>resizeObserver?.disconnect())
const markDrag=ref<{index:number;target:Point;draft:unknown;id:number;signature:string;startX:number;startY:number;pixel:MapPoint|null}|null>(null)
// 点位拖拽松手后浏览器补发的 click 会再次选中该点，用一次标志把它吞掉
const swipedMark=ref(false)
const viewBox=computed(()=>`${viewport.value.x} ${viewport.value.y} ${viewport.value.width} ${viewport.value.height}`)
const mapId=computed(()=>props.routeMode ? routeMapKey.value : selectedId.value)
const signature=computed(()=>map.value?mapSignature(map.value,mapId.value):'')
const geometrySignature=computed(()=>JSON.stringify([mapId.value,map.value?.width,map.value?.height,map.value?.resolution,map.value?.originX,map.value?.originY,map.value?.originYaw]))
const imageUrl=computed(()=>props.routeMode ? routeMap.value?.url : `/api/map/image?t=${encodeURIComponent(signature.value)}&load=${imageRun.value}`)
const grid=computed<GridState>(()=>{
  const id=selectedId.value
  const status=(phase:GridState['phase'],message:string)=>({
    selectedId:id,displayedId:phase==='ready'?id:'',signature:signature.value,phase,message,
  })
  if(!id)return status(store.maps.loading?'loading':'unknown',props.selectedReading?.reason||'栅格预览待核对')
  if(metadataIssue.value)return status(store.map.loading?'loading':'error',metadataIssue.value)
  if(!map.value)return status('loading','正在核对栅格地图与元数据…')
  if(imageError.value)return status('error',imageError.value)
  if(!imageReady.value)return status('loading',`正在加载 ${id} 的栅格…`)
  return status('ready','')
})
watch(grid,state=>{if(!props.routeMode)emit('gridState',state)},{immediate:true})
const activeGrid=computed(()=>!!grid.value.displayedId&&grid.value.displayedId===props.activeReading?.id)
const baseBlock=computed(()=>{
  if(props.routeMode)return ''
  if(grid.value.phase!=='ready')return grid.value.message
  if(!props.activeReading?.id)return props.activeReading?.reason||'机器人活动地图待核对'
  if(!activeGrid.value)return `重定位仅适用于机器人当前活动地图 ${props.activeReading.id}。`
  if(checkingPose.value)return '正在核对地图和位姿…'
  return store.relocateBlock()
})
const pose=computed(()=>{
  if(!activeGrid.value||[form.x,form.y,form.z,form.yaw].some(value=>value.trim()===''))return null
  const values=[form.x,form.y,form.z,form.yaw].map(Number)
  if(!values.every(Number.isFinite)||Math.abs(values[3]!)>180)return null
  return {mapId:selectedId.value,mapKey:signature.value,x:values[0]!,y:values[1]!,z:values[2]!,yaw:values[3]!*Math.PI/180}
})
const submitBlock=computed(()=>baseBlock.value||(!editing.value?'请先进入重定位模式':!pose.value?'请拖动设置朝向，或填写完整有效位姿':store.relocateBlock(pose.value)))
let drag:{start:MapPoint;clientX:number;clientY:number;id:number;signature:string}|null=null
let gesture:{kind:'pan'|'add';clientX:number;clientY:number;id:number;signature:string;view:MapViewport}|null=null
function reset() {drag=null;gesture=null;markDrag.value=null;gestureActive.value=false;form.x='';form.y='';form.z='0';form.yaw='';hint.value=''}
function reloadImage(){
  imageRun.value++
  probeReady.value=layerReady.value=false
  imageError.value=''
}
watch(signature,()=>{reset();reloadImage()}, {flush:'sync'})
watch(activeGrid,valid=>{
  if(!valid&&!props.routeMode&&editing.value){
    editing.value=false
    reset()
    poseIssue.value='地图信息已变化，位姿草稿已清除，请核对后重新选点。'
  }
},{flush:'sync'})
watch(geometrySignature,()=>{if(map.value)viewport.value=fullViewport(map.value)}, {flush:'sync'})
watch(routePicking,value=>{if(value){editing.value=false;reset();panMode.value=false}})
watch(()=>props.routeMode,()=>{editing.value=false;panMode.value=false;reset()})
function imageResult(event:Event) {
  const node=event.target as Element
  if(!mounted||!map.value||imageError.value||(node!==probe.value&&node!==layer.value))return
  const measuring=node===probe.value
  if(node.getAttribute(measuring?'src':'href')!==imageUrl.value)return
  if(event.type==='error'){
    imageError.value=`${mapId.value} 栅格加载失败，请检查地图服务`
  }else if(measuring){
    const image=node as HTMLImageElement
    if(image.naturalWidth!==map.value.width||image.naturalHeight!==map.value.height){
      imageError.value='地图图像尺寸与元数据不一致，请刷新后再操作'
    }else probeReady.value=true
  }else layerReady.value=true
}
function point(event:PointerEvent) {
  return map.value&&canvas.value?clientToMap(map.value,canvas.value.getBoundingClientRect(),event.clientX,event.clientY,viewport.value):null
}
function down(event:PointerEvent) {
  if(event.isPrimary===false||![0,1].includes(event.button)||!map.value||!imageReady.value)return
  // 路线点位上的按下由 downMark 处理，不能同时当作平移起点，否则松手后平移与点位拖拽互相覆盖。
  if((event.target as Element | null)?.closest?.('.route-mark'))return
  if(event.button===1||panMode.value||!editing.value&&!routePicking.value){
    event.preventDefault();gesture={kind:'pan',clientX:event.clientX,clientY:event.clientY,id:event.pointerId,signature:signature.value,view:{...viewport.value}};gestureActive.value=true
    try{canvas.value?.setPointerCapture(event.pointerId)}catch{ /* Optional pointer capture. */ }
    return
  }
  if(routePicking.value){
    if(!routeMap.value||!imageReady.value||store.configurationBlock()||event.button!==0)return
    if(point(event)){event.preventDefault();gesture={kind:'add',clientX:event.clientX,clientY:event.clientY,id:event.pointerId,signature:signature.value,view:{...viewport.value}};gestureActive.value=true;try{canvas.value?.setPointerCapture(event.pointerId)}catch{ /* Optional pointer capture. */ }}
    return
  }
  if(!editing.value||baseBlock.value||event.button!==0)return
  const start=point(event);if(!start||!map.value)return
  const origin=pixelToWorld(map.value,start);if(!origin)return
  event.preventDefault();reset();form.x=origin.x.toFixed(3);form.y=origin.y.toFixed(3)
  drag={start,clientX:event.clientX,clientY:event.clientY,id:event.pointerId,signature:signature.value}
  gestureActive.value=true
  try{canvas.value?.setPointerCapture(event.pointerId)}catch{ /* Pointer capture is not implemented by every test/browser host. */ }
  hint.value='继续拖动箭头设置机头朝向'
}
function update(event:PointerEvent) {
  if(markDrag.value&&event.pointerId===markDrag.value.id){markDrag.value.pixel=point(event);return}
  if(gesture&&event.pointerId===gesture.id){
    if(gesture.signature!==signature.value){gesture=null;gestureActive.value=false;return}
    if(gesture.kind==='pan'&&map.value&&canvas.value){
      // 未超过阈值前不动地图，避免“点一下地图就跑”
      if(Math.hypot(event.clientX-gesture.clientX,event.clientY-gesture.clientY)<4)return
      const box=canvas.value.getBoundingClientRect(),scale=Math.min(box.width/gesture.view.width,box.height/gesture.view.height);if(scale>0)viewport.value=panViewport(map.value,gesture.view,(gesture.clientX-event.clientX)/scale,(gesture.clientY-event.clientY)/scale)}
    return
  }
  if(!drag||event.pointerId!==drag.id||!map.value)return
  if(baseBlock.value||drag.signature!==signature.value){reset();return}
  const end=point(event)
  if(!end||Math.hypot(event.clientX-drag.clientX,event.clientY-drag.clientY)<8){form.yaw='';return}
  const value=poseFromDrag(map.value,drag.start,end)
  if(value){form.yaw=(value.yaw*180/Math.PI).toFixed(3);hint.value='位姿仅预览，确认后才发送'}
}
function up(event:PointerEvent) {
  if(markDrag.value&&event.pointerId===markDrag.value.id){
    const current=markDrag.value
    update(event)
    const moved=Math.hypot(event.clientX-current.startX,event.clientY-current.startY)>=4
    if(current.signature===signature.value&&routeEditor&&routeEditor.state.draft===current.draft&&routeEditor.state.draft?.points[current.index]===current.target&&canDragMark()&&moved){
      const world=current.pixel&&map.value?pixelToWorld(map.value,current.pixel):null
      if(world){current.target.x=Number(world.x.toFixed(3));current.target.y=Number(world.y.toFixed(3));routeEditor.changed()}
    }
    swipedMark.value=moved
    markDrag.value=null;gestureActive.value=false
    // 保持标志到随后的 click 被消费，超时兜底清理避免误吞下一次普通点击
    setTimeout(()=>{swipedMark.value=false},0)
    try{canvas.value?.releasePointerCapture(event.pointerId)}catch{ /* Optional pointer capture. */ }return
  }
  if(gesture&&event.pointerId===gesture.id){
    const current=gesture;update(event);gesture=null;gestureActive.value=false
    if(current.kind==='add'&&current.signature===signature.value&&Math.hypot(event.clientX-current.clientX,event.clientY-current.clientY)<8&&routePicking.value&&routeMap.value&&imageReady.value&&!store.configurationBlock()){const picked=point(event),world=picked&&map.value?pixelToWorld(map.value,picked):null;if(world)routeEditor?.addPoint(world)}
    try{canvas.value?.releasePointerCapture(event.pointerId)}catch{ /* Optional pointer capture. */ }return
  }
  if(!drag||event.pointerId!==drag.id)return
  update(event);drag=null;gestureActive.value=false
  try{canvas.value?.releasePointerCapture(event.pointerId)}catch{ /* Safe without capture. */ }
}
function cancel() {if(drag)reset();markDrag.value=null;gesture=null;gestureActive.value=false}
function changeMode() {
  if(checkingPose.value||(!editing.value&&(baseBlock.value||!currentPoseMap())))return
  poseIssue.value=''
  editing.value=!editing.value;panMode.value=false;reset()
}
function zoom(factor:number,anchor?:MapPoint){if(!map.value||gestureActive.value)return;measure();viewport.value=zoomViewport(map.value,viewport.value,factor,anchor)}
function wheel(event:WheelEvent){if(!map.value||!canvas.value||gestureActive.value)return;const anchor=clientToMap(map.value,canvas.value.getBoundingClientRect(),event.clientX,event.clientY,viewport.value);if(anchor)zoom(event.deltaY<0?1.25:.8,anchor)}
function resetView(){if(map.value&&!gestureActive.value)viewport.value=fullViewport(map.value)}
const draftPixel=computed(()=>map.value&&form.x.trim()&&form.y.trim()?worldToPixel(map.value,Number(form.x),Number(form.y)):null)
const arrow=computed(()=>{
  if(!map.value||!draftPixel.value||!pose.value)return null
  const angle=pose.value.yaw-map.value.originYaw,length=Math.max(8,Math.min(map.value.width,map.value.height)*.12)
  return {x:draftPixel.value.x+Math.cos(angle)*length,y:draftPixel.value.y-Math.sin(angle)*length}
})
const robotPixel=computed(()=>{
  const robot=store.robot.data
  if(!activeGrid.value||!map.value||!robot?.localizationReady||telemetryIssue(store,props.now??store.now))return null
  return worldToPixel(map.value,robot.x,robot.y)
})
function currentPoseMap(){
  const id=grid.value.displayedId
  return mounted&&!!id&&id===props.getActiveReading?.().id&&id===selectedReading(store.maps).id
    &&Date.now()-store.map.updatedAt<15000&&signature.value===mapSignature(store.map.data,id)
}
async function submit() {
  if(submitBlock.value||!pose.value||drag||!props.refreshReadings||!currentPoseMap())return
  const value={...pose.value}
  const run=imageRun.value
  if(!window.confirm(`确认重定位？\n地图：${value.mapId}\nX ${form.x} m / Y ${form.y} m / Z ${form.z} m\n机头朝向 ${form.yaw}°\n请确认这是机器人实际位姿，现场操作员知情。`))return
  poseIssue.value=''
  checkingPose.value=true
  try {
    await props.refreshReadings()
    if(!mounted)return
    if(!editing.value||!currentPoseMap()||imageRun.value!==run||signature.value!==value.mapKey||
      !pose.value||pose.value.x!==value.x||pose.value.y!==value.y||pose.value.z!==value.z||
      pose.value.yaw!==value.yaw||store.relocateBlock(value)){
      poseIssue.value='地图、位姿或设备状态已变化，未提交重定位，请重新核对。'
      return
    }
    await store.relocate(value,true)
  }catch(error){
    if(mounted)poseIssue.value=error instanceof Error?error.message:'请刷新核对地图与定位状态。'
  }finally{checkingPose.value=false}
}
function reported(){
  const robot=store.robot.data
  if(baseBlock.value||!robot||store.robot.stale||robot.stale||!robot.reachable||![robot.x,robot.y,robot.yaw].every(Number.isFinite))return
  reset();editing.value=true;form.x=robot.x.toFixed(3);form.y=robot.y.toFixed(3);form.z=(robot.z??0).toFixed(3);form.yaw=(Math.atan2(Math.sin(robot.yaw),Math.cos(robot.yaw))*180/Math.PI).toFixed(3)
  hint.value='已填入上报位姿，仅辅助，不代表实际位置正确；请核对后确认'
}
const dockPreview=computed(()=>{
  const dock=store.dockPreview
  if(!dock)return null
  if(props.routeMode)return routeMap.value&&routeMapKey.value===dock.mapKey&&routeEditor?.catalog.value?.activeId===dock.mapKey?dock:null
  return activeGrid.value&&grid.value.displayedId===dock.mapKey?dock:null
})
const dockPixel=computed(()=>map.value&&dockPreview.value?worldToPixel(map.value,dockPreview.value.x,dockPreview.value.y):null)
const chargingPixel=computed(()=>map.value&&dockPreview.value?worldToPixel(map.value,dockPreview.value.chargingX,dockPreview.value.chargingY):null)
const effectivePoints=computed(()=>{
  if(!props.routeMode||!routeMap.value)return []
  const points=routeEditor?.state.draft?.points||[],dock=dockPreview.value
  return points.map((p,index)=>index===points.length-1&&p.pointTask?.action==='CHARGE'&&dock&&p.mapId===dock.mapId?{...p,x:dock.x,y:dock.y,z:dock.z,yaw:dock.yaw}:p)
})
const routeMarks=computed(()=>map.value?effectivePoints.value.map((p,index)=>({point:p,index,pixel:markDrag.value?.index===index?markDrag.value.pixel||worldToPixel(map.value!,p.x,p.y):worldToPixel(map.value!,p.x,p.y)})).filter(item=>item.pixel):[])
const routeSegments=computed(()=>{
  const points=effectivePoints.value
  return points.slice(1).flatMap((b,index)=>{const a=points[index]!,start=map.value&&worldToPixel(map.value,a.x,a.y),end=map.value&&worldToPixel(map.value,b.x,b.y);return start&&end&&a.mapId===b.mapId?[{start,end,index}]:[]})
})
function selectMark(index:number){
  if(swipedMark.value){swipedMark.value=false;return}
  if(!routePicking.value&&routeEditor)routeEditor.state.selected=index
}
function canDragMark(){return !!routeEditor?.state.draft&&!!routeMap.value&&props.routeMode&&!routePicking.value&&!panMode.value&&imageReady.value&&!store.configurationBlock()}
function downMark(event:PointerEvent,index:number){
  if(!canDragMark()||event.button!==0||event.isPrimary===false)return
  const target=routeEditor!.state.draft!.points[index];if(!target)return
  if(target.pointTask?.action==='CHARGE'&&dockPreview.value&&target.mapId===dockPreview.value.mapId){event.stopPropagation();hint.value='回充末点由距离自动生成，请调整回充接近距离';return}
  event.stopPropagation();event.preventDefault();measure();routeEditor!.state.selected=index
  markDrag.value={index,target,draft:routeEditor!.state.draft,id:event.pointerId,signature:signature.value,startX:event.clientX,startY:event.clientY,pixel:point(event)};gestureActive.value=true
  swipedMark.value=false
  try{canvas.value?.setPointerCapture(event.pointerId)}catch{ /* Optional pointer capture. */ }
}
</script>

<template>
  <section class="map-workspace-panel" aria-label="主地图与重定位">
    <header class="map-workspace-header">
      <div v-if="routeMode">
        <strong>巡检地图</strong><small>{{ routeMapKey || '请选择巡检地图' }}</small>
      </div>
      <div v-else>
        <strong data-testid="grid-heading">栅格预览地图 · {{ grid.displayedId || (grid.phase==='loading'?'加载中':'未就绪') }}</strong>
        <small v-if="activeGrid">机器人活动地图</small>
        <small v-else-if="grid.displayedId">{{ activeReading?.id ? '仅预览，机器人使用 ' + activeReading.id : '机器人活动地图待核对' }}</small>
      </div>
      <button v-if="!routeMode" data-testid="pose-mode" :disabled="checkingPose || (!!baseBlock && !editing)"
        :aria-describedby="baseBlock ? relocationReasonId : undefined"
        :aria-pressed="editing" @click="changeMode">{{ editing ? '退出重定位' : '重定位' }}</button>
    </header>
    <p v-if="routePicking && map" class="map-block" role="status">点击地图添加路线点位。退出加点后可拖动点位，保存后生效。</p>
    <p v-else-if="!routeMode && baseBlock && grid.displayedId" :id="relocationReasonId" class="map-block" role="status">{{ baseBlock }}</p>
    <p v-if="!routeMode && poseIssue" class="map-block" role="alert">{{ poseIssue }}</p>
    <div class="map-view-tools" aria-label="地图视图工具"><button data-testid="map-zoom-in" :disabled="gestureActive" @click="zoom(2)">＋ 放大</button><button data-testid="map-zoom-out" :disabled="gestureActive" @click="zoom(.5)">－ 缩小</button><button data-testid="map-reset" :disabled="gestureActive" @click="resetView">全图</button><button :aria-pressed="panMode" :disabled="gestureActive" @click="panMode=!panMode">{{ panMode?'退出平移':'平移地图' }}</button><small>{{ map ? (map.width/viewport.width).toFixed(1) : '1.0' }}×<template v-if="routeMode"> · 连线为点位顺序示意</template></small></div>
    <div class="pose-map-surface">
      <template v-if="map">
        <img ref="probe" :key="imageRun" class="map-load-probe" data-testid="pose-map-image" :src="imageUrl" alt="" aria-hidden="true" draggable="false" @load="imageResult" @error="imageResult">
        <svg ref="canvas" data-testid="pose-canvas" :class="{ 'pose-editing':editing&&!panMode }" :viewBox="viewBox" aria-label="地图位姿选择，按住选位置并拖动朝向" role="img" tabindex="0" @wheel.prevent="wheel" @pointerdown="down" @pointermove="update" @pointerup="up" @pointercancel="cancel" @lostpointercapture="cancel" @keydown.esc="reset">
          <image ref="layer" :key="imageRun" data-testid="pose-map-layer" :href="imageUrl"
            @load="imageResult" @error="imageResult" :opacity="routeMode || imageReady ? 1 : 0" x="0" y="0" :width="map.width" :height="map.height" preserveAspectRatio="none" style="pointer-events:none"/>
          <defs><marker :id="markerId" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#ee8d12"/></marker></defs>
          <circle v-if="robotPixel" :cx="robotPixel.x" :cy="robotPixel.y" :r="Math.max(map.width/100,1)" fill="#16a88a" stroke="#072d29" :stroke-width="Math.max(map.width/500,.3)"><title>机器人上报位置</title></circle>
          <line v-for="segment in routeSegments" :key="segment.index" data-testid="route-segment" :x1="segment.start.x" :y1="segment.start.y" :x2="segment.end.x" :y2="segment.end.y" stroke="#2477b8" stroke-width="2" vector-effect="non-scaling-stroke" style="pointer-events:none"/>
          <g v-if="dockPreview&&dockPixel" style="pointer-events:none" data-testid="dock-offset-preview">
            <line v-if="chargingPixel" :x1="dockPixel.x" :y1="dockPixel.y" :x2="chargingPixel.x" :y2="chargingPixel.y" stroke="#9451d8" stroke-width="2" stroke-dasharray="5 4" vector-effect="non-scaling-stroke"/>
            <g :transform="`translate(${dockPixel.x} ${dockPixel.y}) scale(${markerUnit})`"><circle r="7" fill="none" stroke="#9451d8" stroke-width="1.5"/><path :transform="`rotate(${-((dockPreview.yaw-map.originYaw)*180/Math.PI)})`" d="M 0 0 L 22 0 M 16 -4 L 22 0 L 16 4" fill="none" stroke="#9451d8" stroke-width="2"/><text x="10" y="16" font-size="11" fill="#7730bb">回充 {{ dockPreview.distance }}m</text></g>
          </g>
          <g v-for="mark in routeMarks" :key="mark.index" class="route-mark" :pointer-events="routePicking||editing||panMode?'none':'auto'" :transform="`translate(${mark.pixel!.x} ${mark.pixel!.y}) scale(${markerUnit})`" @pointerdown="downMark($event,mark.index)" @click.stop="selectMark(mark.index)"><circle r="5" fill-opacity="0.45" :fill="mark.point.pointTask?.action==='CHARGE'?'#9451d8':mark.point.pointInfo===0?'#3089cb':'#e19019'" :stroke="routeEditor?.state.selected===mark.index?'#fff':'#26323d'" stroke-width="1.2"/><text x="8" y="-6" fill="#1b3344" font-size="11" style="pointer-events:none">P{{ mark.index+1 }}</text></g>
          <g v-if="editing && draftPixel" class="pose-draft"><circle :cx="draftPixel.x" :cy="draftPixel.y" :r="Math.max(map.width/100,1)" fill="#ee8d12" stroke="#392207" :stroke-width="Math.max(map.width/500,.3)"/><line v-if="arrow" data-testid="pose-arrow" :x1="draftPixel.x" :y1="draftPixel.y" :x2="arrow.x" :y2="arrow.y" stroke="#ee8d12" :stroke-width="Math.max(map.width/250,.6)" :marker-end="`url(#${markerId})`"/></g>
        </svg>
      </template>
      <p v-else-if="routeMode" class="empty">{{ routeMapError || (routeMapKey ? '正在读取 106 栅格地图…' : '选择巡检地图后可预览和加点') }}</p>
      <div v-if="!routeMode && !grid.displayedId" :id="relocationReasonId" class="grid-progress" role="status">
        <span>{{ grid.message }}</span>
        <button v-if="map && imageError" type="button" data-testid="grid-reload" @click="reloadImage">重新加载栅格</button>
      </div>
    </div>
    <form v-if="editing" class="pose-form" @submit.prevent="submit">
      <div class="pose-fields"><label v-for="(label,key) in {x:'X / 米',y:'Y / 米',z:'Z / 米',yaw:'朝向 / °'}" :key="key">{{ label }}<input v-model="form[key]" :data-testid="`pose-${key}`" type="number" step="any" :min="key==='yaw'?-180:undefined" :max="key==='yaw'?180:undefined" :disabled="checkingPose || store.directOperation.pending" required></label></div>
      <p class="hint">{{ submitBlock || hint || '拖拽预览后确认；拖动不会下发指令' }}</p>
      <div class="pose-actions"><button type="button" @click="reset" :disabled="checkingPose || store.directOperation.pending">清除草稿</button><button class="primary" type="submit" data-testid="pose-submit" :disabled="!!submitBlock || store.directOperation.pending">{{ checkingPose?'核对中…':store.directOperation.pending?'等待结果…':'确认重定位' }}</button></div>
      <button type="button" :disabled="!!baseBlock||store.robot.stale" @click="reported">填入上报位姿（仅辅助）</button>
      <details><summary>定位诊断与实际提交参数</summary><p class="hint">{{ grid.displayedId }} · X {{ form.x }} / Y {{ form.y }} / Z {{ form.z }} 米 · 朝向 {{ form.yaw }}° / {{ pose?.yaw ?? '—' }} rad</p><p class="hint">{{ store.directOperation.error||store.directOperation.message||'与内部工具共用 RELOCATE 接口。设备0x0001需核对地图与实际位姿，不自动重试。' }}</p></details>
    </form>
  </section>
</template>
