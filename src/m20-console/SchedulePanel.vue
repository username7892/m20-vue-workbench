<script setup lang="ts">
import { routeFeatureBlock } from './patrolReadiness'
import { telemetryIssue } from './deviceDiagnostics'
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import { verified, scheduleReadBlock } from './capabilities'
import { matchesRouteBinding } from './routeMaps'
import { request } from './api'
import { scheduleMotionBlock } from './patrolSchedule'
import { consoleKey } from './store'
import type { PatrolSchedule } from './types'

const props = defineProps<{
  activeMapKey?: string | null
  revisions?: Record<string, string | null>
  refreshCatalog: () => Promise<void>
  catalogReadAt: number
  conflict?: string
}>()
let disposed = false
onBeforeUnmount(() => { disposed = true })

const store=inject(consoleKey)!
const routeId=ref(''),minutes=ref<string|number>('5'),siteConfirmed=ref(false),dirty=ref(false),pending=ref(false)
const localError=ref(''),disableReadback=ref(false)
const states:Record<string,string>={UNCONFIGURED:'未配置',DISABLED:'已停用',READY:'准备首轮',STARTING:'正在启动',STOPPING:'正在停用 · 核对本轮',RUNNING:'本轮运行中',WAITING:'等待下轮',WAITING_MANUAL:'等待手动任务结束',PAUSED:'已暂停，需人工核实'}
const reasons:Record<string,string>={NOT_CONFIGURED:'请先保存路线与间隔',CONFIGURED_REQUIRES_CONFIRMATION:'配置已保存，等待现场确认',RESTART_REQUIRES_CONFIRMATION:'服务重启后须重新确认',OPERATOR_DISABLED:'操作员已停用后续轮次',ROUTE_CHANGED:'路线版本已变化，核实后重新配置',DOCK_PLAN_UNAVAILABLE:'地图、定位或充电位置状态已变化，请核对当前地图和充电记录后重新启用',ROUTE_PLAN_UNAVAILABLE:'请核对保存的路线和末点回充设置后重新启用',MANUAL_TASK_ACTIVE:'手动任务优先，计划不会抢占',CONTROL_DISABLED:'运动控制未启用',START_FAILED:'首轮或下轮启动失败',STATE_UNKNOWN:'后端状态待核实',STOP_REQUESTED:'已请求停止',CONFIG_READ_FAILED:'配置读取失败'}
Object.assign(reasons, {
  CANCELING_START: '正在撤销本轮启动',
  START_ALREADY_COMMITTED: '本轮已发起，正在获取任务编号',
  CURRENT_ROUND_CONTINUES: '后续轮次已停用，本轮继续执行',
  CURRENT_ROUND_STATE_UNKNOWN: '后续轮次已停用，请在工作台核对已提交的本轮状态',
  MAP_PLAN_UNAVAILABLE: '活动地图或路线所属地图无法确认，请核对后重新启用',
})
function parse(value:unknown):PatrolSchedule {
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('周期计划响应不完整，结果未知')
  const v=value as Record<string,unknown>
  const nullableString=(item:unknown)=>item===null||typeof item==='string'
  if(!nullableString(v.routeId)||!nullableString(v.nextRunAt)||!nullableString(v.lastTaskId)||!nullableString(v.reason)
    ||!(v.routeVersion===null||typeof v.routeVersion==='number'&&Number.isSafeInteger(v.routeVersion)&&v.routeVersion>=0)
    ||typeof v.intervalSeconds!=='number'||!Number.isSafeInteger(v.intervalSeconds)||v.intervalSeconds<0||v.intervalSeconds>86400
    ||typeof v.enabled!=='boolean'||typeof v.state!=='string'||!Object.hasOwn(states,v.state)
    ||v.routeId!==null&&(v.routeId===''||v.routeVersion===null||v.intervalSeconds<60)
    ||v.nextRunAt!==null&&!Number.isFinite(Date.parse(v.nextRunAt as string)))
    throw new Error('周期计划响应字段缺失或无效，结果未知；请刷新核实')
  return {routeId:v.routeId as string|null,routeVersion:v.routeVersion as number|null,intervalSeconds:v.intervalSeconds,
    enabled:v.enabled,state:v.state,nextRunAt:v.nextRunAt as string|null,lastTaskId:v.lastTaskId as string|null,reason:v.reason as string|null}
}
const saved=computed(()=>{
  try{return parse(store.schedule.data)}catch{return null}
})
const route=computed(()=>store.routes.data?.find(item=>item.id===routeId.value))
const savedRoute=computed(()=>store.routes.data?.find(item=>item.id===saved.value?.routeId))
const currentMap=computed(()=>{
  const active=store.maps.data?.filter(map=>map.active)
  return !store.maps.stale&&active?.length===1&&active[0]?.id===props.activeMapKey ? active[0].id : ''
})
const routeMap = computed(() => {
  const key = store.routeMaps.data?.find(binding => binding.routeId === savedRoute.value?.id)?.mapKey
  return !store.routeMaps.stale && matchesRouteBinding(savedRoute.value, store.routeMaps.data, key, key && props.revisions?.[key]) ? key : undefined
})
const validMinutes=computed(()=>String(minutes.value).trim()!==''&&Number.isInteger(Number(minutes.value))&&Number(minutes.value)>=1&&Number(minutes.value)<=1440)
const unsaved=computed(()=>!saved.value||routeId.value!==saved.value.routeId||Number(minutes.value)*60!==saved.value.intervalSeconds)
watch(()=>store.schedule.data,()=>{
  if(!dirty.value&&saved.value){routeId.value=saved.value.routeId||'';minutes.value=String(saved.value.intervalSeconds?saved.value.intervalSeconds/60:5)}
},{immediate:true})
watch(()=>[saved.value?.routeId,saved.value?.routeVersion,savedRoute.value?.version,routeMap.value,currentMap.value,props.revisions?.[currentMap.value]].join('|'),()=>{siteConfirmed.value=false})
function sharedBlock() {
  if (disposed || store.stopState.pending) return '正在停止或页面已关闭'
  if (props.conflict) return props.conflict
  if (!verified.schedule) return '当前后端未验证周期计划，仅可查看'
  const scheduleIssue = scheduleReadBlock(store.schedule)
  if (scheduleIssue) return scheduleIssue
  if (store.routeMaps.stale || !props.catalogReadAt || !currentMap.value ||
    [store.routeMaps.updatedAt, store.maps.updatedAt, store.routes.updatedAt, props.catalogReadAt].some(t => Date.now() - t >= 15000)) {
    return '请先核实地图目录、活动地图及路线绑定'
  }
  if (route.value && !matchesRouteBinding(route.value, store.routeMaps.data, currentMap.value, props.revisions?.[currentMap.value])) return '路线版本或地图修订待同步'
  const unsupported = routeFeatureBlock(route.value, verified.charge)
  if (unsupported) return unsupported
  const reason=store.configurationBlock(true)
  if(reason)return reason
  if(store.schedule.loading||store.schedule.stale||store.schedule.error||!saved.value)return '周期计划服务未加载或状态已过期，请刷新核实'
  if(store.routes.loading||store.routes.stale||store.routes.error)return '已保存路线列表未就绪，请刷新'
  return ''
}
function saveReason() {
  return sharedBlock() || scheduleMotionBlock(saved.value) ||
    (!route.value ? '请选择已保存路线' : !validMinutes.value ? '间隔须为 1–1440 的整数分钟' : '')
}
function enableReason() {
  const reason=sharedBlock();if(reason)return reason
  if(store.configuration.uncertain||store.directOperation.uncertain||store.settingsOperation.uncertain)return '操作结果未知，请先核实'
  if(store.mapSession.loading||store.mapSession.stale||!store.mapSession.data)return '建图状态未知，请刷新核实'
  if(store.mapSession.data.mapping)return '正在建图或状态待核实，请先停止并保存'
  if (store.task.data && !['SUCCEEDED', 'FAILED', 'CANCELED', 'CANCELLED'].includes(store.task.data.status)) return '请先结束当前活动任务'
  void store.now
  const reading = telemetryIssue(store, Date.now())
  if (reading) return reading
  if(store.health.data?.controlEnabled !== true)return '机器人运动控制未启用'
  const scheduleBlock=scheduleMotionBlock(saved.value);if(scheduleBlock)return scheduleBlock
  if(!saved.value?.routeId||!savedRoute.value)return '请先保存有效路线配置'
  if (savedRoute.value.version !== saved.value.routeVersion) return '路线已变化，请先重新保存计划'
  if (!store.robot.data?.reachable || store.robot.stale || store.robot.data.stale || store.robot.data.hardwareEmergencyStop !== 0 ||
      !store.robot.data.localizationReady || !store.robot.data.navigationReady || store.robot.data.chargeState !== 0 ||
      [store.robot,store.mapSession].some(r => Date.now() - r.updatedAt >= 15000)) return '请核实设备、定位、急停及充电状态'
  if(unsaved.value)return '表单有未保存更改，请先保存或恢复已保存配置'
  if(!routeMap.value)return '请先在巡检任务中核对路线所属地图并保存'
  if(!currentMap.value)return '等待 GOS 与 106 确认同一张活动地图'
  if(routeMap.value!==currentMap.value)return `请先切换到路线所属地图「${routeMap.value}」并确认定位就绪`
  if(!siteConfirmed.value)return '请先确认现场长期巡检安全条件'
  return ''
}
const saveBlock = computed(() => pending.value ? '请求处理中' : saveReason())
const enableBlock = computed(() => pending.value ? '请求处理中' : enableReason())
const disableBlock = computed(() => !verified.schedule || !!props.conflict || pending.value || !saved.value ||
  !!scheduleReadBlock(store.schedule) || saved.value.state === 'STOPPING' || !saved.value.enabled)
watch(() => store.stopState.pending, () => { siteConfirmed.value = false })
const nextStep=computed(()=>{
  if (!verified.schedule) return '当前后端未验证周期计划，暂不开放保存、启用及停用。'
  if(store.schedule.loading||store.schedule.stale||!saved.value)return '刷新读取真实计划状态；在确认前不要重复启用。'
  switch(saved.value.state){
    case 'UNCONFIGURED':return '选择已保存路线及间隔，保存后再确认启用。'
    case 'DISABLED':return '核实路线版本与现场条件后，可重新确认启用。'
    case 'PAUSED':return '先核实下方暂停原因及机器人状态，不自动恢复；确认条件后重新启用。'
    case 'WAITING_MANUAL':return '等待手动任务完成；计划不会抢占或重叠运行。'
    case 'WAITING':return '等待后端到达下轮时间；停用可阻止后续轮次。'
    case 'STOPPING':return '后续轮次已锁止，正在核对本轮是否已经启动。请观察当前任务。'
    default:return '观察当前任务与机器人反馈；停用仅阻止后续，不取消当前任务。'
  }
})
async function write(kind:'save'|'enable') {
  if(pending.value || (kind==='save'?saveReason():enableReason()))return
  const chosen=routeId.value,seconds=Number(minutes.value)*60
  const fingerprint=JSON.stringify([saved.value,route.value?.version,savedRoute.value?.version,routeMap.value,currentMap.value,props.revisions?.[currentMap.value]])
  const text=kind==='save'?`确认保存周期计划？\n路线：${route.value?.name} v${route.value?.version}\n每轮成功后间隔 ${minutes.value} 分钟。保存后保持停用，必须重新确认启用。`
    :`确认启用并开始首轮？\n${savedRoute.value?.name} v${savedRoute.value?.version} · 地图 ${routeMap.value}\n此后机器人将在每轮成功结束后等待 ${saved.value!.intervalSeconds/60} 分钟，再周期运动；关闭网页不会停止后端计划。请确认现场长期安全条件及操作员知情。`
  if(!window.confirm(text))return
  const valid = store.beginOperation()
  pending.value=true;localError.value='';disableReadback.value=false
  try {
    await Promise.all([store.refreshFresh(), props.refreshCatalog()])
    if (disposed || !valid()) return
    if ((kind==='save'?saveReason():enableReason()) || chosen!==routeId.value || seconds!==Number(minutes.value)*60 ||
      fingerprint!==JSON.stringify([saved.value,route.value?.version,savedRoute.value?.version,routeMap.value,currentMap.value,props.revisions?.[currentMap.value]])) {
      siteConfirmed.value = false
      localError.value = '计划、路线、地图或设备状态已变化，请重新核对'
      return
    }
    store.schedule.invalidate()
    const result=await store.writeConfiguration(async()=>{
      const value=parse(await request(kind==='save'?'/api/patrol/schedule':'/api/patrol/schedule/enable',{
        method:kind==='save'?'PUT':'POST',body:JSON.stringify(kind==='save'?{routeId:chosen,intervalSeconds:seconds}
          :{siteConfirmed:true,routeId:chosen,routeVersion:savedRoute.value?.version,mapKey:routeMap.value}),
      }))
      if(value.routeId!==chosen || value.routeVersion!==route.value?.version || value.intervalSeconds!==seconds || value.enabled!==(kind==='enable'))
        throw new Error('周期计划响应与请求不一致，结果未知，请核实')
      return value
    },true,'schedule',{routeId:chosen,mapKey:currentMap.value,revision:route.value?.version})
    if(result.ok){dirty.value=false;store.schedule.invalidate();store.schedule.accept(result.value);siteConfirmed.value=false}
  } catch (error) {
    if (!disposed) localError.value = error instanceof Error ? error.message : '周期计划校验失败'
  } finally {
    pending.value = false
    siteConfirmed.value = false
  }
}
async function disable() {
  // This safety operation is independent of the configuration lock. Never clear
  // another operation's uncertainty merely because disabling later rounds worked.
  if(disableBlock.value||!window.confirm('确认停用周期巡检？还未发起的本轮会停止启动。已经发起的本轮请在当前任务中核对，需要停止时使用任务停止控制。'))return
  if(disableBlock.value)return
  store.invalidateOperations()
  pending.value=true;localError.value='';disableReadback.value=false
  store.schedule.invalidate()
  try{
    const value=parse(await request('/api/patrol/schedule/disable',{method:'POST'}))
    if(value.enabled)throw new Error('停用响应仍为启用状态，结果未知')
    store.schedule.invalidate();store.schedule.accept(value);siteConfirmed.value=false
    disableReadback.value=true
  }catch(error){
    const detail=error instanceof Error?error.message:'未获得服务器结果'
    localError.value=`停用未确认：${detail}；结果未知，请刷新并核实，不可视为已停止。`
    store.markConfigurationUnknown('schedule',localError.value)
    store.schedule.fail(new Error(localError.value))
  }finally{pending.value=false}
}
const disableFeedback=computed(()=>{
  if(!disableReadback.value||store.schedule.stale||!saved.value)return ''
  if(saved.value.state==='STOPPING')return '服务器正在核对本轮启动结果。'
  if(saved.value.state==='DISABLED'){
    if(saved.value.reason==='CURRENT_ROUND_CONTINUES')return '后续轮次已停用。本轮可在当前任务中查看和停止。'
    if(saved.value.reason==='CURRENT_ROUND_STATE_UNKNOWN')return '后续轮次已停用。请刷新工作台并核对本轮状态。'
    return '服务器已确认停用周期计划。'
  }
  return ''
})
function refresh(){void store.refresh().catch(error=>{localError.value=error instanceof Error?error.message:'刷新失败'})}
function restore(){dirty.value=false;if(saved.value){routeId.value=saved.value.routeId||'';minutes.value=String(saved.value.intervalSeconds?saved.value.intervalSeconds/60:5)}siteConfirmed.value=false}
function formatTime(value:string|null){return value?new Date(value).toLocaleString('zh-CN',{hour12:false}):'暂无安排'}

</script>

<template>
  <section class="schedule-panel" aria-label="周期巡检计划">
    <p class="schedule-help">每轮成功完成后等待指定间隔再启动，不重叠运行。计划由后端执行，不依赖网页保持打开。</p>
    <p v-if="store.schedule.loading||store.schedule.stale||!saved" class="schedule-warning" role="status">计划服务未加载或状态不可用，请刷新；不能据此认为计划已停用。</p>
    <template v-else>
      <div class="schedule-status" role="status"><strong>{{ states[saved.state] }}{{ saved.enabled?' · 计划已启用':'' }}</strong><span>已保存路线：{{ saved.routeId||'未配置' }} <template v-if="saved.routeVersion!==null">v{{ saved.routeVersion }}</template></span><span v-if="routeMap">路线地图 {{ routeMap }}</span><span>下轮时间：{{ formatTime(saved.nextRunAt) }}</span><span>最近任务：{{ saved.lastTaskId||'暂无' }}</span></div>
      <p v-if="saved.routeId && !routeMap" class="schedule-warning" role="status">
        {{ savedRoute ? '路线「'+savedRoute.name+'」的地图绑定或修订待核对' : '无法核对已保存路线，请刷新列表' }}
      </p>
      <p v-if="savedRoute && savedRoute.version !== saved.routeVersion" class="schedule-warning" role="status">
        计划引用 v{{ saved.routeVersion }}，同一路线当前为「{{ savedRoute.name }}」v{{ savedRoute.version }}。请核对路线、地图绑定和回充配置，再重新保存计划。
      </p>
      <p v-if="saved.reason" class="schedule-warning">原因：{{ reasons[saved.reason]||'请根据后端原因核实' }} <code>{{ saved.reason }}</code></p>
    </template>
    <p v-if="store.schedule.error" class="schedule-error" role="alert">{{ store.schedule.error }}</p>
    <p class="schedule-next">下一步：{{ nextStep }}</p>
    <form @submit.prevent="write('save')">
      <label>已保存路线<select v-model="routeId" data-testid="schedule-route" :disabled="pending" @change="dirty=true;siteConfirmed=false"><option value="">请选择已保存路线</option><option v-for="item in store.routes.data" :key="item.id" :value="item.id">{{ item.name }} · v{{ item.version }}</option></select></label>
      <p v-if="store.routes.error" class="schedule-error">{{ store.routes.error }}</p>
      <label>每轮成功后的间隔 / 分钟<input v-model="minutes" data-testid="schedule-minutes" type="number" min="1" max="1440" step="1" :disabled="pending" @input="dirty=true;siteConfirmed=false"></label>
      <p class="schedule-help">保存后的计划处于停用状态，需要重新确认启用。已启用时请先停用，再保存。路线修改后需重新核实版本。</p>
      <button type="submit" data-testid="schedule-save" :disabled="!!saveBlock" :title="saveBlock">保存计划配置</button>
      <p v-if="saveBlock" class="schedule-help">{{ saveBlock }}</p>
      <button v-if="unsaved&&saved?.routeId" type="button" :disabled="pending" @click="restore">恢复已保存配置</button>
    </form>
    <label class="schedule-site"><input v-model="siteConfirmed" data-testid="schedule-site" type="checkbox" :disabled="pending || !verified.schedule || !saved">我已核实现场长期巡检条件、路线安全、后续周期运动及人员知情。</label>
    <button data-testid="schedule-enable" :disabled="!!enableBlock" :title="enableBlock" @click="write('enable')">确认启用并开始首轮</button>
    <p v-if="enableBlock" class="schedule-help">{{ enableBlock }}</p>
    <button data-testid="schedule-disable" class="schedule-disable" :disabled="disableBlock" @click="disable">{{ saved?.state==='STOPPING'?'正在核对本轮':'请求停用周期巡检' }}</button>
    <p class="schedule-help">已经发起的本轮仍可在当前任务中查看和停止。</p>
    <p v-if="pending" role="status">请求处理中，请勿重复提交…</p>
    <p v-if="localError||store.configuration.error" class="schedule-error" role="alert">{{ localError||store.configuration.error }}</p>
    <p v-if="store.configuration.uncertain" class="schedule-warning" role="alert">操作结果未知，需读取服务器状态并人工核实；切换面板不会解除等待。</p>
    <p v-if="disableFeedback" role="status">{{ disableFeedback }}</p>
    <p v-else-if="store.configuration.message" role="status">{{ store.configuration.message }}</p>
    <button :disabled="store.refreshing||pending" @click="refresh">刷新计划与任务状态</button>
  </section>
</template>

<style scoped>
.schedule-panel{min-width:0;font-size:13px;line-height:1.65;color:var(--ui-text,#dce8f2)}.schedule-panel h2{font-size:16px}.schedule-panel button,.schedule-panel select,.schedule-panel input:not([type=checkbox]){min-height:44px;width:100%;max-width:100%;font:inherit}.schedule-panel button{margin-top:8px;white-space:normal;overflow-wrap:anywhere;text-align:left}.schedule-panel form{border-top:1px solid var(--ui-line,#344553);padding-top:14px;margin-top:16px}.schedule-panel label{display:grid;gap:6px;margin-top:12px}.schedule-panel select,.schedule-panel input:not([type=checkbox]){min-width:0;background:var(--ui-surface,#152431);color:inherit;border:1px solid var(--ui-line,#466073);border-radius:5px;padding:8px}.schedule-help{font-size:12px;color:var(--ui-muted,#95aabd);overflow-wrap:anywhere}.schedule-status{display:grid;gap:4px;padding:12px;background:var(--ui-inset,#172735);border-left:3px solid var(--ui-accent,#4ac9b5);overflow-wrap:anywhere}.schedule-warning{color:var(--ui-warning,#e3b671);overflow-wrap:anywhere}.schedule-error{color:var(--ui-danger,#f2ab94);overflow-wrap:anywhere}.schedule-next{border-bottom:1px solid var(--ui-line,#344553);padding-bottom:12px}.schedule-panel .schedule-site{display:flex;align-items:flex-start;gap:10px;padding:12px 0;min-height:44px}.schedule-site input{width:20px;height:20px;flex-shrink:0;margin-top:2px;accent-color:var(--ui-accent,#4ac9b5)}.schedule-disable{border-color:var(--ui-danger-line,#9c6857)}code{font-size:11px;overflow-wrap:anywhere}
</style>
