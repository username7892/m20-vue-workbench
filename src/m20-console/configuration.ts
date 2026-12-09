import { reactive } from 'vue'
import { HttpError } from './api'
import { scheduleMotionBlock } from './patrolSchedule'
import type { Resource } from './polling'
import type { Health,PatrolSchedule,Task } from './types'
interface Context {busy:boolean;health:Resource<Health>;task:Resource<Task>;schedule:Resource<PatrolSchedule>;pendingLaunch:unknown;settingsOperation:{pending:boolean;uncertain:boolean}}
const key='m20-v2-configuration-pending'
export function createConfigurationControl(context:Context,disposed:()=>boolean,directUnknown:()=>boolean) {
  const configuration=reactive({pending:false,uncertain:false,error:'',message:'',scope:'routes' as string})
  try{const saved=sessionStorage.getItem(key);if(saved){configuration.uncertain=true;try{configuration.scope=JSON.parse(saved).scope||'unknown'}catch{configuration.scope='unknown'}}}catch{configuration.uncertain=true;configuration.scope='unknown'}
  function configurationBlock(allowSchedule=false) {
    if(disposed())return '页面已关闭'
    if(context.busy||configuration.pending)return '请求处理中，请等待结果'
    if(configuration.uncertain)return '上次保存结果未知，请先重新读取服务器数据并核对'
    if(directUnknown()||context.pendingLaunch||context.settingsOperation.pending||context.settingsOperation.uncertain)return '控制或设置结果未确认，请先核对'
    if(context.health.stale||context.health.data?.status!=='UP'||Date.now()-context.health.updatedAt>15000)return '服务状态不可用，请刷新'
    const scheduleBlock=scheduleMotionBlock(context.schedule.data)
    if(!allowSchedule&&scheduleBlock)return scheduleBlock
    if(context.task.stale||context.task.error||context.task.loading||Date.now()-context.task.updatedAt>15000)return '任务状态未知，请刷新'
    if(!allowSchedule&&context.task.data&&!['SUCCEEDED','FAILED','CANCELED'].includes(context.task.data.status))return '任务运行中，暂不编辑配置'
    return ''
  }
  async function writeConfiguration<T>(run:()=>Promise<T>,allowSchedule=false,scope=allowSchedule?'schedule':'routes'):Promise<{ok:true;value:T}|{ok:false}> {
    const reason=configurationBlock(allowSchedule)
    if(reason){configuration.error=reason;return {ok:false}}
    configuration.scope=scope
    try{sessionStorage.setItem(key,JSON.stringify({scope}))}catch{configuration.error='无法保存请求记录，已阻止写入';return {ok:false}}
    context.busy=true;configuration.pending=true;configuration.error='';configuration.message=''
    try{
      const value=await run();sessionStorage.removeItem(key);configuration.message='服务器已保存，请核对当前数据';return {ok:true,value}
    }catch(error){
      configuration.uncertain=!(error instanceof HttpError)||error.status>=500||error.status===408
      configuration.error=`${error instanceof Error?error.message:String(error)}${configuration.uncertain?'。结果未知，请读取服务器版本核对，勿直接重复保存。':''}`
      if(!configuration.uncertain)try{sessionStorage.removeItem(key)}catch{configuration.uncertain=true}
      return {ok:false}
    }finally{configuration.pending=false;context.busy=false}
  }
  function confirmConfigurationRead(confirmed:boolean,scope='routes') {
    if(!confirmed||configuration.pending||context.busy||configuration.scope!==scope)return false
    try{sessionStorage.removeItem(key)}catch{return false}
    configuration.uncertain=false;configuration.message='已人工核对服务器版本；不等于原请求成功';return true
  }
  function markConfigurationUnknown(scope:string,error:string){configuration.scope=scope;configuration.uncertain=true;configuration.error=error;try{sessionStorage.setItem(key,JSON.stringify({scope}))}catch{configuration.error+='；浏览器无法保存未知记录，请勿刷新后重复下发'}}
  return {configuration,configurationBlock,writeConfiguration,confirmConfigurationRead,markConfigurationUnknown}
}
