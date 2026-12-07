export interface DashboardTotals {
  tasks:number; succeeded:number; failed:number; active:number; cancelled:number; other:number
  peopleTracks:number|null; noHelmet:number|null; rfidReads:number|null; rfidAbnormal:number|null; rfidUnknown:number|null; objectRecords:number|null
}
export interface DashboardSummary {
  from:string; to:string; zone:string; generatedAt:string; skippedRecords:number
  totals:DashboardTotals
  daily:{date:string;tasks:number;succeeded:number;failed:number;peopleTracks:number|null;noHelmet:number|null;rfidAbnormal:number|null;objects:number|null}[]
  categories:{label:string;count:number}[]
  tasks:{items:{id:string;routeName:string;status:string;createdAt:string;finishedAt:string|null;failureCode:string|null}[];total:number;page:number;size:number}
}
export function shanghaiToday(now=new Date()):string {
  const parts=new Intl.DateTimeFormat('en',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now)
  const part=(key:string)=>parts.find(p=>p.type===key)!.value
  return `${part('year')}-${part('month')}-${part('day')}`
}
export function daysBefore(date:string,days:number):string {
  const result=new Date(`${date}T00:00:00Z`);result.setUTCDate(result.getUTCDate()-days);return result.toISOString().slice(0,10)
}
export function rangeError(from:string,to:string):string {
  const valid=(date:string)=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date
  if(!valid(from)||!valid(to))return '请选择有效日期'
  if(from>to)return '开始日期不能晚于结束日期'
  return (Date.parse(to)-Date.parse(from))/86400000>=366?'一次最多查询366天':''
}
export const statusText=(status:string)=>({CREATED:'已创建',INITIALIZED:'已初始化',RUNNING:'进行中',PAUSED:'已暂停',SUCCEEDED:'成功',FAILED:'失败',CANCELED:'已取消',CANCELLED:'已取消'}[status]||status||'未知')
export const reportHref=(id:string)=>`/api/tasks/${encodeURIComponent(id)}/report.html`
export const dashboardTime=(value:string)=>new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})

export async function readDashboard(from:string,to:string,page:number,signal:AbortSignal):Promise<DashboardSummary> {
  const query=new URLSearchParams({from,to,page:String(page)})
  const response=await fetch(`/api/dashboard?${query}`,{signal,cache:'no-store',headers:{Accept:'application/json'}})
  if(!response.ok)throw new Error(`读取失败：HTTP ${response.status}`)
  const data=await response.json() as DashboardSummary
  if(data?.from!==from||data?.to!==to||!data.totals||!Array.isArray(data.daily)||!Array.isArray(data.categories)||!Array.isArray(data.tasks?.items)||data.tasks.page!==page)
    throw new Error('统计响应不完整，请核对前后端版本')
  return data
}
