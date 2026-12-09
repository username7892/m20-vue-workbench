<script setup lang="ts">
import {computed,inject,onUnmounted,ref,watch} from 'vue'
import {consoleKey} from './store'
import {HttpError,request} from './api'
import {requireActiveDockMap} from './dockCalibration'
interface Dock{x:number;y:number;z:number;yaw:number;mapId:number}
interface Position{x:number;y:number;yaw:number;observedAt:string}
interface View{coordinates:{chargingPose:Position|null;approachPose:Dock|null;confirmedPose:Dock|null;source:string;requiresConfirmation:boolean;revision:number;generation:number;approachGeneration:number;reason:string;mapKey?:string;chargingGeneration?:number|null;offsetDistanceMeters?:number|null};savedApproach:Dock|null}
const props=defineProps<{mapId:number;mapKey?:string}>(),store=inject(consoleKey)!
const value=ref<View|null>(null),error=ref(''),message=ref(''),reading=ref(false),saving=ref(false),readAt=ref(0)
const distance=ref('1'),distanceDirty=ref(false)
function preview(data:View){
  const c=data.coordinates,p=c.confirmedPose,d=c.offsetDistanceMeters
  store.dockPreview=c.source==='CHARGING_OFFSET'&&!c.requiresConfirmation&&p&&p.mapId===props.mapId&&c.mapKey&&c.chargingGeneration===c.generation&&d!=null&&Number.isFinite(d)&&d>=.2&&d<=5&&c.chargingPose
    ?{...p,mapKey:c.mapKey,distance:d,revision:c.revision,chargingX:c.chargingPose.x,chargingY:c.chargingPose.y}:null
  if(!distanceDirty.value)distance.value=String(d??1)
}
const offsetBlock=computed(()=>{
  if(reading.value||saving.value)return '请求处理中'
  const common=store.configurationBlock();if(common)return common
  const c=value.value?.coordinates
  if(error.value||!c||Date.now()-readAt.value>15000)return '请先读取当前充电坐标'
  if(store.mapSession.data?.mapping)return '建图中，不能修改回充设置'
  if(!c.chargingPose||!c.mapKey||c.chargingGeneration!==c.generation)return '请在本次地图重新记录充电位置；旧文件不推测地图归属'
  const d=Number(distance.value)
  if(!String(distance.value).trim()||!Number.isFinite(d)||d<.2||d>5)return '距离须为0.2～5米'
  return ''
})
async function saveOffset(){
  if(offsetBlock.value||!value.value)return
  const id=props.mapId,mapKey=props.mapKey,previous=value.value.coordinates,distanceMeters=Number(distance.value)
  saving.value=true;message.value=''
  try{
    let revision:number
    try{
      if(mapKey)await requireActiveDockMap(mapKey)
      const latest=parse(await request(`/api/dock-coordinates?mapId=${id}`)).coordinates
      if(disposed||id!==props.mapId||mapKey!==props.mapKey||latest.mapKey!==previous.mapKey||latest.generation!==previous.generation
        ||!latest.chargingPose||latest.chargingGeneration!==latest.generation){
        throw new Error('充电位置已变化，请刷新后重新生成接近点')
      }
      revision=latest.revision
    }catch(reason){error.value=reason instanceof Error?reason.message:String(reason);return}
    const result=await store.writeConfiguration(async()=>{
      const data=parse(await request('/api/dock-coordinates/offset',{method:'POST',body:JSON.stringify({mapId:id,revision,distanceMeters})}))
      if(data.coordinates.source!=='CHARGING_OFFSET'||data.coordinates.requiresConfirmation||data.coordinates.revision<=revision||!data.coordinates.confirmedPose||data.coordinates.confirmedPose.mapId!==id)throw new Error('回充设置未核实，请重新读取')
      return data
    },false,'dock-coordinates')
    if(!disposed&&id===props.mapId&&result.ok){value.value=result.value;readAt.value=Date.now();distanceDirty.value=false;preview(result.value);message.value='回充设置已保存；启动巡检时统一确认，未发送运动指令。'}
  }finally{saving.value=false}
}
let generation=0,disposed=false
function parse(raw:unknown):View{
  if(!raw||typeof raw!=='object')throw new Error('充电坐标响应无效')
  const v=raw as View,c=v.coordinates
  const pose=(p:Position|Dock|null)=>p===null||!!p&&[p.x,p.y,p.yaw].every(n=>typeof n==='number'&&Number.isFinite(n))&&Math.abs(p.yaw)<=Math.PI
  const dock=(p:Dock|null)=>pose(p)&&(p===null||Number.isFinite(p.z)&&Number.isSafeInteger(p.mapId)&&p.mapId>=0)
  if(!c||typeof c.requiresConfirmation!=='boolean'||typeof c.source!=='string'||![c.revision,c.generation].every(n=>Number.isSafeInteger(n)&&n>=0)||!Number.isSafeInteger(c.approachGeneration)||!pose(c.chargingPose)||!dock(c.approachPose)||!dock(c.confirmedPose)||!dock(v.savedApproach))throw new Error('充电坐标字段不完整，请重新读取')
  if(props.mapKey&&c.mapKey!==props.mapKey)throw new Error('回充坐标尚未关联到此路线的当前地图')
  return v
}
async function load(){
  if(reading.value||saving.value||disposed)return
  reading.value=true;error.value='';const id=props.mapId,seq=++generation
  try{const data=parse(await request(`/api/dock-coordinates?mapId=${id}`));if(!disposed&&id===props.mapId&&seq===generation){value.value=data;readAt.value=Date.now();preview(data)}}
  catch(reason){if(!disposed&&seq===generation){error.value=reason instanceof Error?reason.message:String(reason);store.dockPreview=null}}
  finally{if(seq===generation)reading.value=false}
}
defineExpose({load})
function block(source:'MANUAL'|'APPROACH'){
  if(reading.value||saving.value)return '请求处理中'
  const common=store.configurationBlock();if(common)return common
  if(error.value||!value.value||Date.now()-readAt.value>15000)return '请先读取当前充电坐标'
  if(store.mapSession.data?.mapping)return '建图中，请先保存并确认地图'
  if(!Number.isSafeInteger(props.mapId)||props.mapId<0)return '点位编号无效'
  if(source==='MANUAL'&&(!value.value.savedApproach||value.value.savedApproach.mapId!==props.mapId))return '请先在下方手动保存接近点'
  const c=value.value.coordinates
  if(source==='APPROACH'&&(!c.approachPose||c.approachPose.mapId!==props.mapId||c.approachGeneration!==c.generation))return '尚无本次地图的有效退桩坐标'
  return ''
}
async function confirm(source:'MANUAL'|'APPROACH'){
  if(block(source)||!value.value)return
  const id=props.mapId,mapKey=props.mapKey,previous=value.value.coordinates
  const target=(view:View)=>source==='MANUAL'?view.savedApproach:view.coordinates.approachPose
  const selected=target(value.value)
  if(!selected||!window.confirm(`确认当前地图的回充接近点？\nX ${selected.x} / Y ${selected.y} / Z ${selected.z} 米，朝向 ${(selected.yaw*180/Math.PI).toFixed(1)}°`))return
  if(block(source)||id!==props.mapId||mapKey!==props.mapKey)return
  saving.value=true;message.value=''
  const sameTarget=(target:Dock|null)=>target?.mapId===id&&target.x===selected.x&&target.y===selected.y&&target.z===selected.z&&target.yaw===selected.yaw
  async function readRevision(){
    const latest=parse(await request(`/api/dock-coordinates?mapId=${id}`))
    const c=latest.coordinates
    if(disposed||props.mapId!==id||props.mapKey!==mapKey||c.mapKey!==previous.mapKey||c.generation!==previous.generation
      ||c.source!==previous.source||!sameTarget(target(latest))||source==='APPROACH'&&c.approachGeneration!==c.generation){
      throw new HttpError(409,'地图或回充接近点已更新，请刷新后重新核对')
    }
    return c.revision
  }
  function send(revision:number){
    return request('/api/dock-coordinates/confirm',{method:'POST',body:JSON.stringify({mapId:id,revision,source})})
  }
  try{
    let revision:number
    try{
      if(mapKey)await requireActiveDockMap(mapKey)
      revision=await readRevision()
    }catch(reason){error.value=reason instanceof Error?reason.message:String(reason);return}
    const result=await store.writeConfiguration(async()=>{
      let raw
      try{raw=await send(revision)}
      catch(reason){
        if(!(reason instanceof HttpError)||reason.status!==409)throw reason
        const refreshed=await readRevision().catch(()=>{throw reason})
        if(refreshed===revision)throw reason
        revision=refreshed
        raw=await send(revision)
      }
      const data=parse(raw)
      if(data.coordinates.requiresConfirmation||!sameTarget(data.coordinates.confirmedPose)||data.coordinates.revision<=revision)throw new Error('确认结果未核实，请重新读取')
      return data
    },false,'dock-coordinates')
    if(!disposed&&id===props.mapId&&result.ok){value.value=result.value;readAt.value=Date.now();preview(result.value);message.value='已确认当前地图的回充接近点。'}
  }finally{saving.value=false}
}
watch(()=>props.mapId,()=>{generation++;reading.value=false;value.value=null;store.dockPreview=null;distanceDirty.value=false;void load()},{immediate:true})
const timer=setInterval(()=>void load(),3000)
onUnmounted(()=>{disposed=true;generation++;clearInterval(timer)})
const position=(p:Position|Dock)=>`X ${p.x} / Y ${p.y} · 朝向 ${(p.yaw*180/Math.PI).toFixed(1)}°`
</script>
<template><section class="coordinate-card" aria-label="自动充电坐标">
  <header><strong>自动记录的充电坐标</strong><button type="button" :disabled="reading||saving" @click="load">刷新</button></header>
  <p v-if="error" class="error-text">{{ error }}</p>
  <template v-if="value"><p v-if="value.coordinates.requiresConfirmation" class="warning">请确认当前地图的回充接近点。</p>
    <p v-if="value.coordinates.chargingPose">充电时位置 {{ position(value.coordinates.chargingPose) }}</p><p v-else>尚未观察到连续确认的充电位置。</p>
    <p v-if="value.savedApproach">已保存的接近点 {{ position(value.savedApproach) }}</p>
    <p v-if="value.coordinates.approachPose">退桩站稳位置：{{ position(value.coordinates.approachPose) }}</p>
    <p v-if="value.coordinates.confirmedPose&&!value.coordinates.requiresConfirmation">当前回充接近点：{{ position(value.coordinates.confirmedPose) }} · {{ value.coordinates.source==='CHARGING_OFFSET'?'充电位置反向生成':value.coordinates.source==='MANUAL'?'人工确认':'退桩实测' }}</p>
    <label>回充接近距离 / 米<input data-testid="coordinate-distance" v-model="distance" @input="distanceDirty=true" type="number" min="0.2" max="5" step="0.1" :disabled="reading||saving"></label>
    <small>沿充电朝向反向延长线生成，朝向保持一致。导航Z为当前二维地图参考平面0，不是实测高度。保存设置不启动运动，启动巡检时统一确认。</small>
    <button type="button" data-testid="coordinate-offset-save" :disabled="!!offsetBlock" :title="offsetBlock" @click="saveOffset">保存距离并生成回充接近点</button><small v-if="offsetBlock">{{ offsetBlock }}</small>
    <button type="button" data-testid="coordinate-auto" :disabled="!!block('APPROACH')" :title="block('APPROACH')" @click="confirm('APPROACH')">使用本次退桩坐标</button><small v-if="block('APPROACH')">{{ block('APPROACH') }}</small>
    <button type="button" data-testid="coordinate-manual" :disabled="!!block('MANUAL')" :title="block('MANUAL')" @click="confirm('MANUAL')">确认已保存的回充接近点</button><small v-if="block('MANUAL')">{{ block('MANUAL') }}</small>
  </template><p v-else-if="reading">正在读取充电坐标…</p>
  <p v-if="message" role="status">{{ message }}</p><p v-if="store.configuration.error" class="error-text">{{ store.configuration.error }}</p>
</section></template>
<style scoped>.coordinate-card{padding:12px;border:1px solid var(--ui-line);border-radius:6px;margin:12px 0;font-size:12px;line-height:1.7}.coordinate-card header{display:flex;align-items:center;justify-content:space-between;gap:8px}.coordinate-card button{min-height:38px;font-size:12px;white-space:normal;margin:4px 0}.coordinate-card small{display:block;color:var(--ui-muted)}.coordinate-card p{overflow-wrap:anywhere}</style>
