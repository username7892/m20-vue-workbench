import type {Route,Task} from './types'
const key='m20-v2-last-patrol-route'
export function lastPatrolRoute(){try{return localStorage.getItem(key)||''}catch{return ''}}
export function rememberPatrolRoute(id:string){if(!id)return;try{localStorage.setItem(key,id)}catch{/* A display preference must not fail a control request. */}}
export function observedPatrolRoute(routes:Route[],task:Task|null|undefined){
 const id=task?.route?.id
 return id&&routes.some(r=>r.id===id)&&Array.isArray(task!.route.points)&&task!.route.points.some(p=>p.pointInfo!==3&&p.pointTask?.action!=='CHARGE')?id:''
}
export function defaultPatrolRoute(routes:Route[],task:Task|null|undefined,serverRouteId=''){
 const observed=observedPatrolRoute(routes,task)
 if(observed&&['RUNNING','PAUSED'].includes(task!.status))return observed
 if(routes.some(r=>r.id===serverRouteId))return serverRouteId
 const saved=lastPatrolRoute()
 return routes.some(r=>r.id===saved)?saved:observed||routes[0]?.id||''
}
