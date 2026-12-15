import { reactive, shallowRef, watch } from 'vue'
import { HttpError, request, requestId } from './api'
import { telemetryIssue } from './deviceDiagnostics'
import { verified, scheduleReadBlock } from './capabilities'
import { scheduleMotionBlock } from './patrolSchedule'
import { mapSignature, validMap, type RelocationPose } from './mapPose'
import { worldToPixel, type Resource } from './polling'
import type { Health,Robot,Task,MapMetadata,MapOption,MapSession,PatrolSchedule } from './types'

interface Context {
  health:Resource<Health>; robot:Resource<Robot>; task:Resource<Task>; map:Resource<MapMetadata>; maps:Resource<MapOption[]>
  now:number; busy:boolean; pendingLaunch:unknown; settingsOperation:{pending:boolean;uncertain:boolean}
  mapSession?:Resource<MapSession>;schedule?:Resource<PatrolSchedule>;configuration?:{uncertain:boolean}
  refreshFresh?:()=>Promise<void>
  picking: boolean
  invalidateOperations: () => void
}
const key='m20-v2-direct-pending'
const mapSwitchPrefix='WORKBENCH_MAP_SWITCH:'
export function createDirectControl(context:Context,disposed:()=>boolean) {
  const pendingWorkbenchSwitch=shallowRef('')
  const uncertain=shallowRef(false)
  const operation=reactive({pending:false,error:'',message:'',kind:'',requestId:'',
    get uncertain() {return uncertain.value||Boolean(pendingWorkbenchSwitch.value)},
    set uncertain(value) {uncertain.value=value},
  })
  const relocationNotice=shallowRef<{mapId:string; after:number} | null>(null)
  try {
    let saved=sessionStorage.getItem(key)
    const switchItem=JSON.parse(sessionStorage.getItem('m20-workbench-map-switch') || 'null')
    if (!saved && typeof switchItem?.id === 'string' && switchItem.id) {
      saved=mapSwitchPrefix+switchItem.id
      sessionStorage.setItem(key,saved)
    }
    if (saved?.startsWith(mapSwitchPrefix)) {
      pendingWorkbenchSwitch.value=saved.slice(mapSwitchPrefix.length)
      operation.kind='SWITCH'
      operation.error='切图结果待核对，请在实时工作台的当前地图中核对。'
    } else if (saved) {
      operation.uncertain=true
      if (saved.startsWith('{')) {
        const record=JSON.parse(saved)
        operation.kind=record.kind || ''
        operation.requestId=record.requestId || ''
      } else {
        operation.kind=saved==='起立'?'STAND_UP':saved==='趴下'?'LIE_DOWN':
          saved==='重定位'||saved.startsWith('RELOCATE:')?'RELOCATE':''
      }
      operation.error='上次直接控制结果未确认，请现场核对后人工解除等待。'
    }
  } catch { operation.uncertain=true;operation.error='无法读取控制记录，请启用会话存储并核对现场状态。' }
  const fresh=(resource:{stale:boolean;error:string;loading:boolean;updatedAt:number})=>!resource.stale&&!resource.error&&!resource.loading&&Date.now()-resource.updatedAt<15000
  watch([relocationNotice,()=>operation.pending,()=>context.robot.updatedAt,()=>context.maps.updatedAt],()=>{
    const notice=relocationNotice.value
    const robot=context.robot.data
    if(!notice||disposed()||operation.pending||context.busy||!fresh(context.robot)||!fresh(context.maps)
      ||context.robot.updatedAt<=notice.after||context.maps.updatedAt<=notice.after
      ||telemetryIssue(context, Date.now())||!robot?.localizationReady)return
    const active=context.maps.data?.filter(map=>map.active) ?? []
    if(active.length!==1||active[0]!.id!==notice.mapId)return
    operation.error=''
    relocationNotice.value=null
  })
  function block(ignoreUncertain=false,allowMapping=false) {
    if(disposed())return '实机控制已暂停或正在停止'
    if(context.busy||operation.pending)return '正在等待控制请求结果'
    if(!ignoreUncertain&&operation.uncertain)return '上一直接控制结果未确认，请先现场核对'
    if(context.configuration?.uncertain)return '上次配置保存结果未知，请核对'
    void context.now
    const reading = telemetryIssue(context, Date.now())
    if(reading)return reading
    if(context.health.data?.controlEnabled !== true)return '服务未就绪或控制开关未开启'
    if(!ignoreUncertain && !allowMapping) {
      if (!context.schedule) return '周期计划状态未知，请刷新'
      const reason=scheduleReadBlock(context.schedule)
      if (reason) return reason
    }
    const scheduleBlock=scheduleMotionBlock(context.schedule?.data)
    if(scheduleBlock)return scheduleBlock
    if(!allowMapping&&context.mapSession?.data?.mapping)return '建图中，请先停止并保存地图'
    if(context.pendingLaunch)return '上次启动请求结果待核对'
    if(context.settingsOperation.pending)return '设置请求正在处理'
    if(context.settingsOperation.uncertain)return '上次设置结果待核对'
    if(!fresh(context.task))return '任务状态尚未确认'
    if(context.task.data&&!['SUCCEEDED','FAILED','CANCELED'].includes(context.task.data.status))return '存在活动任务，请先结束任务'
    return ''
  }
  function postureBlock() {
    const reason=block()
    if(reason)return reason
    if(!verified.posture)return '当前后端未验证姿态操作与任务互斥'
    if(context.picking)return '请先完成或退出重定位点选'
    if(!context.mapSession||!fresh(context.mapSession)||context.mapSession.data?.mapping!==false)return '请核对建图状态'
    if(context.robot.data?.hardwareEmergencyStop!==0)return '请核对实机急停状态'
    if(context.robot.data.chargeState!==0)return '请核对充电与退桩状态'
    return ''
  }
  function relocateBlock(pose?:RelocationPose, activeMap?:MapMetadata) {
    const reason=block();if(reason)return reason
    const map=activeMap ?? context.map.data
    if(!fresh(context.maps)||(!activeMap&&!fresh(context.map))||!validMap(map)||map.stale)return '地图或元数据不可用、已陈旧'
    if(activeMap&&(!context.mapSession||!fresh(context.mapSession)))return '地图操作状态未知，请刷新'
    const selected=context.maps.data?.filter(item=>activeMap?item.active:item.selected)||[]
    if(selected.length!==1||!selected[0]!.active)return activeMap?'GOS 尚未确认机器人活动地图':'请预览机器人当前活动地图'
    if(pose) {
      if(pose.mapId!==selected[0]!.id||pose.mapKey!==mapSignature(map,selected[0]!.id))return '地图已变化，请重新选择位姿'
      if(![pose.x,pose.y,pose.z,pose.yaw].every(Number.isFinite)||Math.abs(pose.yaw)>Math.PI||!worldToPixel(map,pose.x,pose.y))return '位姿无效、超出地图或朝向范围'
    }
    return ''
  }
  async function dispatch(path:string,body:{operation?:string;action?:string;[key:string]:unknown},label:string,relocationMapId?:string,trackedMapId?:string) {
    const relocation=Boolean(relocationMapId)
    relocationNotice.value=null
    operation.error='';operation.message=''
    operation.requestId=requestId()
    operation.kind=body.operation || body.action || ''
    const receipt=JSON.stringify({kind:operation.kind,requestId:operation.requestId,mapId:body.mapId})
    try {sessionStorage.setItem(key,trackedMapId ? mapSwitchPrefix+trackedMapId : receipt)}catch {operation.error='无法保存控制记录，已阻止下发';return}
    if(trackedMapId)pendingWorkbenchSwitch.value=trackedMapId
    operation.pending=true;context.busy=true
    try {
      const response=await request<{accepted:boolean;operation?:string;mapping?:boolean;rawErrorCode?:string;message?:string}>(path,{
        method:'POST',headers:{'X-Request-Id':operation.requestId},body:JSON.stringify(body),
      },path==='/api/internal/operations'&&!relocation?130000:12000)
      if(response?.accepted===false) {
        context.invalidateOperations()
        operation.error=`请求被拒绝：${response.rawErrorCode||response.message||'未提供原因'}`
        if(relocationMapId)relocationNotice.value={mapId:relocationMapId,after:Date.now()}
      } else {
        if(response?.accepted!==true||(path==='/api/internal/operations'&&typeof response.mapping!=='boolean')||(relocation&&(response.operation!=='RELOCATE'||response.mapping!==false)))throw new Error('控制响应不完整，结果未知')
        if(typeof response.mapping==='boolean'){
          context.mapSession?.invalidate()
          context.mapSession?.accept({mapping:response.mapping})
        }
        operation.message=relocation?'定位初始化请求已接受，请观察定位反馈；不代表定位成功。':`${label}请求已接受，请观察设备实际反馈。`
      }
      if(!trackedMapId||!response.accepted) {
        sessionStorage.removeItem(key)
        if(trackedMapId)pendingWorkbenchSwitch.value=''
      }
      return response?.accepted===true
    } catch(error) {
      context.invalidateOperations()
      // The gateway uses 502 for both a confirmed robot rejection and a transport failure.
      const rejected=Boolean(relocationMapId&&error instanceof HttpError&&error.status===502
        && /^HTTP 502：\s*重定位被拒绝[：:]/.test(error.message))
      const resultUnknown=!rejected&&(!(error instanceof HttpError)||error.status>=500||error.status===408)
      if(!trackedMapId)operation.uncertain=resultUnknown
      operation.error=`${error instanceof Error?error.message:String(error)}${resultUnknown?'。结果未确认，不自动重试，请现场核对。':''}`
      if(!resultUnknown) {try{sessionStorage.removeItem(key);if(trackedMapId)pendingWorkbenchSwitch.value=''}catch{operation.uncertain=true}}
      if(rejected&&!operation.uncertain)relocationNotice.value={mapId:relocationMapId,after:Date.now()}
    } finally {operation.pending=false;context.busy=false}
  }
  return {
    directOperation:operation,
    directBlock:block,
    postureBlock,
    trackedMapSwitch() {return pendingWorkbenchSwitch.value},
    relocateBlock,
    mapOperationBlock(op:string,id?:string) {
      const reason=block(false,op==='SAVE');if(reason)return reason
      if(!context.mapSession||!fresh(context.mapSession)||typeof context.mapSession.data?.mapping!=='boolean')return '地图操作状态未知，请刷新'
      if(context.mapSession.data.mapping&&op!=='SAVE')return '请先停止并保存建图'
      if(['SWITCH','RENAME','DELETE'].includes(op)) {
        if(!context.maps.data?.some(map=>map.id===id)||!context.maps||!fresh(context.maps))return '请选择已同步地图'
        if(['RENAME','DELETE'].includes(op)&&context.maps.data.some(map=>map.id===id&&(map.active||map.selected)))return '不能修改或删除活动图及当前预览图，请先预览其他地图'
      }
      return ''
    },
    async mapOperation(op:string,id?:string,name?:string,_trackSwitch=false) {
      if(!['START','SAVE','SWITCH','RENAME','DELETE'].includes(op))return
      const reason=this.mapOperationBlock(op,id);if(reason){operation.error=reason;return}
      if(op==='RENAME'&&(!name||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name))){operation.error='地图名称仅用字母数字、点、下划线或短横线';return}
      const accepted = await dispatch('/api/internal/operations',{operation:op,...(id?{mapId:id}:{}),...(name?{name}:{})},'地图操作',undefined,
        op==='SWITCH'?id:undefined)
      await context.refreshFresh?.()
      return accepted === true
    },
    async relocate(pose:RelocationPose,confirmed:boolean,activeMap?:MapMetadata) {
      if(!confirmed)return
      const reason=relocateBlock(pose,activeMap);if(reason){if(!operation.pending)operation.error=reason;return}
      return dispatch('/api/internal/operations',{operation:'RELOCATE',mapId:pose.mapId,x:pose.x,y:pose.y,z:pose.z,yaw:pose.yaw},'重定位',pose.mapId)
    },
    async directAction(action:'STAND_UP'|'LIE_DOWN',confirmed:boolean) {
      if(!confirmed||!['STAND_UP','LIE_DOWN'].includes(action))return
      const reason=postureBlock();if(reason){if(!operation.pending)operation.error=reason;return}
      const accepted=await dispatch('/api/robot/actions',{action},action==='STAND_UP'?'起立':'趴下')
      void context.refreshFresh?.()
      return accepted
    },
    canResolveMapSwitch(id:string) {
      if(pendingWorkbenchSwitch.value!==id||uncertain.value||block(true))return false
      try {return sessionStorage.getItem(key)===mapSwitchPrefix+id} catch {return false}
    },
    resolveMapSwitch(id:string) {
      if(!this.canResolveMapSwitch(id))return false
      try{sessionStorage.removeItem(key)}catch{operation.error='无法清除切图记录，继续保留等待';return false}
      pendingWorkbenchSwitch.value='';operation.error='';operation.message=''
      return true
    },
    canReleaseDirect() {return !pendingWorkbenchSwitch.value&&operation.uncertain&&!block(true,true)},
    releaseDirect(confirmed:boolean) {
      if(!confirmed||!this.canReleaseDirect())return false
      try{sessionStorage.removeItem(key)}catch{operation.error='无法清除控制记录，继续保留等待';return false}
      relocationNotice.value=null
      operation.error='';operation.uncertain=false;operation.message='已人工核对并解除等待，不等于原请求执行成功。'
      return true
    },
  }
}
