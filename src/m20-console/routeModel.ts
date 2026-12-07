import type { Point,PointTask,Route } from './types'
export const taskDefaults=():PointTask=>({action:'NONE',light:'BOTH',flashMode:'DURATION',durationMs:3000,blinkCount:3,intervalMs:500,waitMs:0,manualApproval:false,spinCircles:1,standoffMeters:1.5,arrivalAction:'FLASH',targetMode:'BOTH',approachSpeed:null})
export const pointDefaults=(sequence:number):Point=>({sequence,x:0,y:0,z:0,yaw:1000,mapId:0,pointInfo:1,gait:0x3002,speed:1,manner:0,obstacleMode:0,navigationMode:1,mode:'FLAT',stairAngleDeg:30,stairDirection:'UP',stairRiseM:.18,pointTask:taskDefaults()})
export function copyRoute(route:Route):Route {return JSON.parse(JSON.stringify(route))}
export function transitCandidates(route:Route):number[]{return route.points.flatMap((p,i)=>i<route.points.length-1&&(p.pointInfo??1)===1&&(p.pointTask?.action??'NONE')==='NONE'&&!(p.pointTask?.waitMs??0)&&!p.pointTask?.manualApproval?[i]:[])}
export function pointKind(point:Point){return point.pointInfo===3?'LEGACY_DOCK':point.pointTask?.action==='CHARGE'?'CHARGE':point.pointInfo===0?'TRANSIT':'TASK'}
export function setPointKind(point:Point,kind:string) {
  if(kind==='LEGACY_DOCK')return
  point.pointInfo=kind==='TRANSIT'?0:1
  point.pointTask={...taskDefaults(),...point.pointTask,action:kind==='CHARGE'?'CHARGE':'NONE'}
  if(kind==='TRANSIT'){point.pointTask.waitMs=0;point.pointTask.manualApproval=false}
}
export function estimateStairZ(previous:Point,point:Point) {
  if(point.mode!=='STAIR')return null
  const angle=point.stairAngleDeg??30
  if(![previous.x,previous.y,previous.z??0,point.x,point.y,angle].every(Number.isFinite)||angle<=0||angle>=90)return null
  return (previous.z??0)+Math.hypot(point.x-previous.x,point.y-previous.y)*Math.tan(angle*Math.PI/180)*(point.stairDirection==='DOWN'?-1:1)
}
export function isAutonomousRoute(route:Route) {
  return route.points.every((p,i)=>(p.navigationMode??1)===1&&(p.mode??'FLAT')==='FLAT'&&(p.gait??0x3002)===0x3002&&(p.speed??1)===1&&(p.manner??0)===0&&(p.obstacleMode??0)===0&&[0,1].includes(p.pointInfo??1)&&(p.yaw===1000||(i===route.points.length-1&&p.pointTask?.action==='CHARGE'&&Math.abs(p.yaw)<=Math.PI)))
    &&(!route.personInterruption||((route.personInterruption.targetMode??'OFF')==='OFF'&&(route.personInterruption.approachSpeed??1)===1))
}
export function routeIssues(route:Route):string[] {
  const issues:string[]=[]
  if(!route.name.trim())issues.push('请填写路线名称')
  if(!route.points.length)issues.push('路线至少需要一个点')
  route.points.forEach((p,i)=>{
    const add=(message:string)=>issues.push(`P${i+1}：${message}`)
    if(![p.x,p.y,p.z??0,p.yaw].every(Number.isFinite))add('坐标与朝向必须为有效数字')
    if(!Number.isInteger(p.mapId)||p.mapId<0)add('地图编号须为非负整数')
    if(![0,1,3].includes(p.pointInfo??1))add('点类型不受支持')
    if(![0,1,2].includes(p.speed??1))add('速度只能选择0/1/2档')
    if(![0x3002,0x3003].includes(p.gait??0x3002))add('步态不受支持')
    if(![0,1].includes(p.manner??0)||![0,1].includes(p.obstacleMode??0)||![0,1].includes(p.navigationMode??1))add('姿态、避障或导航方式无效')
    if(p.navigationMode===1&&(p.mode==='STAIR'||p.gait===0x3003||p.speed!==1))add('自主导航仅允许平地低速，楼梯或其他速度请明确选择直线导航')
    if(p.yaw!==1000&&Math.abs(p.yaw)>Math.PI)add('朝向须为自动或-180°～180°')
    if(!['FLAT','STAIR'].includes(p.mode??'FLAT'))add('地形模式不受支持')
    if(!Number.isFinite(p.stairAngleDeg??30)||(p.stairAngleDeg??30)<=0||(p.stairAngleDeg??30)>=90||!Number.isFinite(p.stairRiseM??.18)||(p.stairRiseM??.18)<=0)add('楼梯角度需在0～90°之间、台阶高度须大于0')
    const task={...taskDefaults(),...p.pointTask}
    if(task.action==='CHARGE'&&(i!==route.points.length-1||p.pointInfo===3))add('充电任务仅允许末点任务点；不要与物理充电终点混用')
    if(['SCAN_SEEK','MULTI_PERSON_SPIN','PERSON_APPROACH'].includes(task.action)&&p.mode==='STAIR')add('旋转找人任务只允许平地点')
    if(task.action==='SCAN_SEEK'&&(!Number.isInteger(task.spinCircles)||task.spinCircles!<1||task.spinCircles!>5||!Number.isFinite(task.standoffMeters)||task.standoffMeters!<1.5||task.standoffMeters!>4))add('人员搜查圈数须1～5、停靠距离参考须1.5～4米')
    if((p.pointInfo===0||p.pointInfo===3)&&(task.action!=='NONE'||task.waitMs!>0||task.manualApproval))add('过渡点或物理充电终点不能配置到点动作')
    if(!['NONE','BLINK_LIGHT','SCAN_SEEK','CHARGE','MULTI_PERSON_SPIN','PERSON_APPROACH'].includes(task.action))add('到点任务不受支持')
    if(!Number.isInteger(task.durationMs)||task.durationMs!<200||task.durationMs!>60000||!Number.isInteger(task.blinkCount)||task.blinkCount!<1||task.blinkCount!>60||!Number.isInteger(task.intervalMs)||task.intervalMs!<100||task.intervalMs!>5000||!Number.isInteger(task.waitMs)||task.waitMs!<0||task.waitMs!>300000)add('到点任务时长或次数超出允许范围')
  })
  return issues
}
