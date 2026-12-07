<script setup lang="ts">
import { computed, inject, onUnmounted, reactive, ref, watch } from 'vue'
import { HttpError, request } from './api'
import { consoleKey } from './store'

interface Dock {x:number;y:number;z:number;yaw:number;mapId:number}
interface Calibration {mapId:number;dock:Dock;version:number;updatedAt:string}
const props=defineProps<{mapId:number}>()
const store=inject(consoleKey)!
const readDTO=ref<Calibration|null>(null),readState=ref<'loading'|'ready'|'missing'|'error'>('loading')
const reading=ref(false),saving=ref(false),readError=ref(''),hint=ref(''),conflict=ref(false)
const form=reactive<Record<'x'|'y'|'z'|'yaw',string|number>>({x:'',y:'',z:'',yaw:''})
let generation=0,disposed=false,readController:AbortController|undefined
const validId=computed(()=>Number.isSafeInteger(props.mapId)&&props.mapId>=0)
function parse(value:unknown,id:number):Calibration {
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('桩位响应不完整，请重新读取核实')
  const v=value as Record<string,unknown>,dock=v.dock
  if(!dock||typeof dock!=='object'||Array.isArray(dock))throw new Error('桩位坐标响应不完整')
  const p=dock as Record<string,unknown>
  if(v.mapId!==id||p.mapId!==id||!['x','y','z','yaw'].every(key=>typeof p[key]==='number'&&Number.isFinite(p[key]))
    ||Math.abs(p.yaw as number)>Math.PI||typeof v.version!=='number'||!Number.isSafeInteger(v.version)||v.version<0
    ||typeof v.updatedAt!=='string'||!Number.isFinite(Date.parse(v.updatedAt)))throw new Error('桩位响应字段、地图或版本无效，请重新读取核实')
  return {mapId:id,dock:{mapId:id,x:p.x as number,y:p.y as number,z:p.z as number,yaw:p.yaw as number},version:v.version,updatedAt:v.updatedAt}
}
function fillDTO(value:Calibration|null) {
  if(value){form.x=value.dock.x;form.y=value.dock.y;form.z=value.dock.z;form.yaw=value.dock.yaw*180/Math.PI}
  else{form.x='';form.y='';form.z='';form.yaw=''}
}
async function load(changed=false) {
  readController?.abort()
  const seq=++generation,id=props.mapId
  readError.value='';hint.value='';conflict.value=false
  reading.value=false
  if(changed){readDTO.value=null;fillDTO(null)}
  readState.value='loading'
  if(!validId.value){readState.value='error';readError.value='地图编号必须为非负整数';return}
  reading.value=true
  const controller=readController=new AbortController()
  const timer=setTimeout(()=>controller.abort(),12000)
  try{
    // Keep 204 distinct from a malformed 200/null: only an authoritative 204
    // authorizes creating version 0. A failed read never means uncalibrated.
    const response=await fetch(`/api/dock-calibrations/${id}`,{method:'GET',cache:'no-store',headers:{Accept:'application/json'},signal:controller.signal})
    if(!response.ok)throw new Error(`HTTP ${response.status}：桩位读取失败，请重新读取`)
    const value=response.status===204?null:parse(await response.json(),id)
    if(disposed||seq!==generation||props.mapId!==id)return
    readDTO.value=value;fillDTO(value);readState.value=value?'ready':'missing'
  }catch(error){
    if(disposed||seq!==generation||props.mapId!==id)return
    readState.value='error'
    readError.value=controller.signal.aborted?'桩位读取超时或已取消，请重新读取':error instanceof Error?error.message:String(error)
  }finally{clearTimeout(timer);if(seq===generation)reading.value=false}
}
watch(()=>props.mapId,()=>{void load(true)},{immediate:true})
onUnmounted(()=>{disposed=true;generation++;readController?.abort()})
const pose=computed<Dock|null>(()=>{
  if(!validId.value||Object.values(form).some(value=>String(value).trim()===''))return null
  const x=Number(form.x),y=Number(form.y),z=Number(form.z),degrees=Number(form.yaw)
  if(![x,y,z,degrees].every(Number.isFinite)||Math.abs(degrees)>180)return null
  return {x,y,z,yaw:degrees*Math.PI/180,mapId:props.mapId}
})
const saveBlock=computed(()=>{
  if(saving.value||reading.value)return '请求处理中，请等待结果'
  if(!validId.value)return '地图编号无效'
  const reason=store.configurationBlock(false);if(reason)return reason
  if(readState.value!=='ready'&&readState.value!=='missing')return '必须先成功读取当前地图桩位，不能以版本 0 覆盖未知数据'
  if(conflict.value)return '桩位保存冲突，请先重新读取版本'
  if(!pose.value)return '请填写有限的 X/Y/Z，朝向须在 -180° 到 180° 之间'
  return ''
})
const robotBlock=computed(()=>{
  const resource=store.robot,robot=resource.data
  if(saving.value)return '保存处理中'
  if(resource.loading||resource.stale||resource.error||!robot?.reachable||robot.stale||store.now-resource.updatedAt>15000)return '机器人上报位姿不可达或已过期，请刷新后核实'
  if(![robot.x,robot.y,robot.z,robot.yaw].every(value=>typeof value==='number'&&Number.isFinite(value))||Math.abs(robot.yaw)>Math.PI)return '机器人 X/Y/Z 或朝向不完整，不能假定缺失坐标'
  return ''
})
function fillRobot() {
  if(robotBlock.value)return
  const robot=store.robot.data!
  form.x=robot.x;form.y=robot.y;form.z=robot.z!;form.yaw=robot.yaw*180/Math.PI
  hint.value='仅填入上报位姿，尚未保存；请核对它属于本地图，并是物理充电接近点及正确朝向。'
}
async function save() {
  if(saveBlock.value||!pose.value)return
  const id=props.mapId,seq=generation,version=readDTO.value?.version??0,value={...pose.value}
  if(!window.confirm(`明确确认保存充电接近点？\n地图 ${id}，读取版本 ${version}\nX ${value.x} / Y ${value.y} / Z ${value.z} 米，朝向 ${form.yaw}°\n必须核对物理充电接近点和朝向；这不是路线末点，不会自动执行充电或移动。`))return
  if(saveBlock.value||id!==props.mapId||seq!==generation||version!==(readDTO.value?.version??0)||JSON.stringify(value)!==JSON.stringify(pose.value))return
  saving.value=true;hint.value=''
  let rejectedConflict=false
  try{
    const result=await store.writeConfiguration(async()=>{
      try{return parse(await request(`/api/dock-calibrations/${id}`,{method:'PUT',body:JSON.stringify({dock:value,version})}),id)}
      catch(error){rejectedConflict=error instanceof HttpError&&error.status===409;throw error}
    },false,`dock:${id}`)
    if(disposed||id!==props.mapId||seq!==generation)return
    if(result.ok){readDTO.value=result.value;fillDTO(result.value);readState.value='ready';hint.value='服务器已保存此地图的桩位，请核对只读坐标；未下发运动指令。'}
    else if(rejectedConflict){conflict.value=true;hint.value='版本冲突，保留上次读取结果；请重新读取后核对，不能直接重复保存。'}
  }finally{saving.value=false}
}
</script>

<template>
  <section class="dock-calibration" aria-label="充电桩标定">
    <header><strong>地图 {{ mapId }} · 充电接近点</strong><button type="button" data-testid="dock-read" :disabled="reading||saving" @click="load()">重新读取桩位</button></header>
    <p class="dock-note">已有桩位自动使用，末点充电任务不是桩位。无需为了添加末点充电任务重复标定。</p>
    <p v-if="reading" role="status">正在读取当前地图桩位…</p>
    <p v-if="readError" class="dock-error" role="alert">{{ readError }}；读取失败不表示尚未标定。</p>
    <div v-if="readDTO" class="dock-readonly" :class="{'dock-old':readState!=='ready'}"><strong>{{ readState==='ready'?'已保存桩位':'上次读取桩位（当前状态未确认）' }} · v{{ readDTO.version }}</strong><span>X {{ readDTO.dock.x }} / Y {{ readDTO.dock.y }} / Z {{ readDTO.dock.z }} m</span><span>朝向 {{ (readDTO.dock.yaw*180/Math.PI).toFixed(2) }}°</span><small>更新时间 {{ readDTO.updatedAt }}</small></div>
    <p v-else-if="readState==='missing'" class="dock-warning">此地图尚未标定桩位。请独立核实物理充电接近点，不能直接使用路线末点代替。</p>
    <details>
      <summary>可选：手动标定 / 修改接近点</summary>
      <p class="dock-note">仅在桩位缺失或需要修正时操作。坐标及朝向必须独立核对；表单编辑或填入当前位姿都不会自动保存。</p>
      <button type="button" data-testid="dock-fill" :disabled="!!robotBlock" :title="robotBlock" @click="fillRobot">填入机器人当前上报位姿（仅辅助）</button>
      <p v-if="robotBlock" class="dock-note">{{ robotBlock }}</p>
      <form @submit.prevent="save">
        <div class="dock-fields"><label v-for="(label,key) in {x:'X / 米',y:'Y / 米',z:'Z / 米',yaw:'朝向 / °'}" :key="key">{{ label }}<input v-model="form[key]" :data-testid="`dock-${key}`" type="number" step="any" :min="key==='yaw'?-180:undefined" :max="key==='yaw'?180:undefined" :disabled="saving||reading" required></label></div>
        <p v-if="saveBlock" class="dock-note">{{ saveBlock }}</p>
        <button type="submit" data-testid="dock-save" :disabled="!!saveBlock" :title="saveBlock">明确确认后保存桩位</button>
      </form>
    </details>
    <p v-if="hint" role="status">{{ hint }}</p>
    <p v-if="store.configuration.scope===`dock:${mapId}`&&store.configuration.error" class="dock-error" role="alert">{{ store.configuration.error }}</p>
    <p v-if="store.configuration.uncertain" class="dock-warning">配置结果未知，请读取对应服务器版本并核实；切换面板不会解除等待。</p>
  </section>
</template>

<style scoped>
.dock-calibration{min-width:0;border:1px solid var(--ui-line,#344553);padding:12px;border-radius:6px;color:var(--ui-text,#dce8f2);font-size:12px;line-height:1.65}.dock-calibration header{display:flex;gap:8px;align-items:center;justify-content:space-between}.dock-calibration button,.dock-calibration input,.dock-calibration summary{min-height:44px;font:inherit;max-width:100%}.dock-calibration button{white-space:normal;overflow-wrap:anywhere}.dock-calibration summary{cursor:pointer;align-content:center;color:var(--ui-accent,#4ac9b5);padding:10px 0}.dock-calibration summary:focus-visible{outline:2px solid var(--ui-accent,#4ac9b5)}.dock-note{color:var(--ui-muted,#95aabd);overflow-wrap:anywhere}.dock-readonly{display:grid;gap:4px;padding:10px;background:var(--ui-inset,#172735);overflow-wrap:anywhere}.dock-old,.dock-warning{color:var(--ui-warning,#e3b671)}.dock-error{color:var(--ui-danger,#f2ab94);overflow-wrap:anywhere}.dock-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:12px}.dock-fields label{display:grid;gap:5px}.dock-fields input{width:100%;min-width:0;border:1px solid var(--ui-line,#466073);border-radius:5px;padding:8px;color:inherit;background:var(--ui-surface,#152431)}form button{width:100%}
</style>
