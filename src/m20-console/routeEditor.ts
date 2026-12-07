import { reactive,type InjectionKey } from 'vue'
import { request,requestId } from './api'
import type { createConsoleStore } from './store'
import type { Route,Point } from './types'
import { copyRoute,pointDefaults,routeIssues,estimateStairZ,taskDefaults } from './routeModel'
export function createRouteEditor(store:ReturnType<typeof createConsoleStore>) {
  const state=reactive({draft:null as Route|null,selected:0,dirty:false,isNew:false,adding:false,error:'',message:''})
  function load(route:Route){state.draft=copyRoute(route);state.selected=0;state.dirty=false;state.isNew=false;state.adding=false;state.error='';state.message=''}
  function create(){state.draft={id:'route-'+requestId(),name:'新巡检路线',version:1,points:[],returnToDock:null,recognitionMode:'OFF'};state.selected=0;state.dirty=true;state.isNew=true;state.adding=false;state.error='';state.message='新草稿未保存'}
  function changed(){state.dirty=true;state.message=''}
  function copyAsNew(){if(!state.draft)return;state.draft=copyRoute(state.draft);state.draft.id='route-'+requestId();state.draft.name+=' · 副本';state.draft.version=1;state.isNew=true;changed()}
  function addPoint(world:{x:number;y:number}) {
    if(!state.draft)return
    const previous=state.draft.points[state.draft.points.length-1]
    const point:Point={...pointDefaults(state.draft.points.length),...(previous?{mapId:previous.mapId,mode:previous.mode,gait:previous.gait,speed:previous.speed,manner:previous.manner,navigationMode:previous.navigationMode,obstacleMode:previous.obstacleMode,stairAngleDeg:previous.stairAngleDeg,stairDirection:previous.stairDirection,stairRiseM:previous.stairRiseM,z:previous.z}:{}),x:Number(world.x.toFixed(3)),y:Number(world.y.toFixed(3)),pointTask:taskDefaults()}
    if(previous&&point.mode==='STAIR')point.z=Number(estimateStairZ(previous,point)?.toFixed(3)??previous.z??0)
    point.pointInfo=previous?.pointInfo===0?0:1
    state.draft.points.push(point);state.selected=state.draft.points.length-1;changed()
  }
  function remove(){if(!state.draft)return;state.draft.points.splice(state.selected,1);state.selected=Math.max(0,state.selected-1);changed()}
  function move(direction:number){if(!state.draft)return;const next=state.selected+direction;if(next<0||next>=state.draft.points.length)return;const [point]=state.draft.points.splice(state.selected,1);state.draft.points.splice(next,0,point!);state.selected=next;changed()}
  async function save() {
    if(!state.draft)return null
    const issues=routeIssues(state.draft);if(issues.length){state.error=issues.join('；');return null}
    const body=copyRoute(state.draft);body.points=body.points.map((point,sequence)=>({...point,sequence}))
    state.error=''
    const result=await store.writeConfiguration(async()=>{
      const value=await request<Route>(state.isNew?'/api/routes':'/api/routes/'+encodeURIComponent(body.id),{method:state.isNew?'POST':'PUT',body:JSON.stringify(body)})
      if(!value||value.id!==body.id||!Array.isArray(value.points)||!Number.isInteger(value.version))throw new Error('路线保存响应不完整，请核对服务器版本')
      return value
    })
    if(!result.ok)return null
    load(result.value);state.message='已保存，全部点位参数来自服务器读回'
    store.routes.accept([...(store.routes.data||[]).filter(route=>route.id!==result.value.id),result.value])
    return result.value
  }
  async function deleteRoute(){
    const draft=state.draft;if(!draft||state.isNew)return
    const result=await store.writeConfiguration(()=>request('/api/routes/'+encodeURIComponent(draft.id),{method:'DELETE'}))
    if(result.ok){store.routes.accept((store.routes.data||[]).filter(route=>route.id!==draft.id));state.draft=null;state.dirty=false;state.adding=false;state.message='路线已删除'}
  }
  return {state,load,create,changed,copyAsNew,addPoint,remove,move,save,deleteRoute}
}
export const routeEditorKey:InjectionKey<ReturnType<typeof createRouteEditor>>=Symbol('route-editor')
