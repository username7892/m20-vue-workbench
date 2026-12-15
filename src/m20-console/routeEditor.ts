import { samePointActions } from '../shared/routeChecks.js'
import { computed,reactive,type InjectionKey,type Ref } from 'vue'
import { request,requestId } from './api'
import type { createConsoleStore } from './store'
import { matchesRouteBinding } from './routeMaps'
import type { Route,Point } from './types'
import { copyRoute,pointDefaults,routeIssues,estimateStairZ,taskDefaults } from './routeModel'
import type { WorkbenchMapCatalog } from '../workbench/useWorkbenchMapCatalog'
export function createRouteEditor(store:ReturnType<typeof createConsoleStore>,catalog:Ref<WorkbenchMapCatalog | null>) {
  const preview = reactive({ key: '', revision: '', map: null as null | {width:number; height:number} })
  const state=reactive({draft:null as Route|null,mapKey:'',selected:0,dirty:false,isNew:false,adding:false,binding:false,error:'',message:''})
  const hasMap=computed(()=>!!catalog.value?.maps.includes(state.mapKey))
  function load(route:Route){state.draft=copyRoute(route);state.mapKey=store.routeMaps.data?.find(item=>item.routeId===route.id)?.mapKey??'';state.selected=0;state.dirty=false;state.isNew=false;state.adding=false;state.error='';state.message=''}
  function create(){state.draft={id:'route-'+requestId(),name:'新巡检路线',version:1,points:[],returnToDock:null,recognitionMode:'OFF'};state.mapKey=catalog.value?.activeId??'';state.selected=0;state.dirty=true;state.isNew=true;state.adding=false;state.error='';state.message='新草稿未保存'}
  function changed(){state.dirty=true;state.message=''}
  function copyAsNew(){if(!state.draft)return;state.draft=copyRoute(state.draft);state.draft.id='route-'+requestId();state.draft.name+=' · 副本';state.draft.version=1;state.isNew=true;changed()}
  function addPoint(world:{x:number;y:number}) {
    if(!state.draft||!hasMap.value)return
    const previous=state.draft.points[state.draft.points.length-1]
    const point:Point={...pointDefaults(state.draft.points.length),...(previous?{mapId:previous.mapId,mode:previous.mode,gait:previous.gait,speed:previous.speed,manner:previous.manner,navigationMode:previous.navigationMode,obstacleMode:previous.obstacleMode,stairAngleDeg:previous.stairAngleDeg,stairDirection:previous.stairDirection,stairRiseM:previous.stairRiseM,z:previous.z}:{}),x:Number(world.x.toFixed(3)),y:Number(world.y.toFixed(3)),pointTask:taskDefaults()}
    if(previous&&point.mode==='STAIR')point.z=Number(estimateStairZ(previous,point)?.toFixed(3)??previous.z??0)
    point.pointInfo=previous?.pointInfo===0?0:1
    state.draft.points.push(point);state.selected=state.draft.points.length-1;changed()
  }
  function remove(){if(!state.draft)return;state.draft.points.splice(state.selected,1);state.selected=Math.max(0,state.selected-1);changed()}
  function move(direction:number){if(!state.draft)return;const next=state.selected+direction;if(next<0||next>=state.draft.points.length)return;const [point]=state.draft.points.splice(state.selected,1);state.draft.points.splice(next,0,point!);state.selected=next;changed()}
  async function save() {
    if(!state.draft||state.binding)return null
    const key=state.mapKey
    const revision=catalog.value?.revisions?.[key]
    if (!revision) { state.error='地图修订未知，请刷新地图目录后核对';return null }
    if(!hasMap.value){state.error='请选择 106 上可用的巡检地图';return null}
    const issues=routeIssues(state.draft);if(issues.length){state.error=issues.join('；');return null}
    const body=copyRoute(state.draft);body.points=body.points.map((point,sequence)=>({...point,sequence}))
    const isNew=state.isNew
    // Editing a route must not silently migrate a legacy binding, even when
    // the map key has not changed. The separate repair action never rewrites points.
    if (!isNew && !matchesRouteBinding(body,store.routeMaps.data,key,revision)
      && !window.confirm('原路线与当前地图修订尚未匹配。已逐点核对新地图，确认保存路线并重新绑定？')) return null
    if (!isNew && (store.routes.stale || store.routes.data?.find(route=>route.id===body.id)?.version !== body.version)) {
      state.error='路线版本已变化，请重新读取后再保存'
      return null
    }
    state.error=''
    const current=store.beginOperation()
    const result=await store.writeConfiguration(async()=>{
      const value=await request<Route>(isNew?'/api/routes':'/api/routes/'+encodeURIComponent(body.id),{method:isNew?'POST':'PUT',body:JSON.stringify(body)})
      if(!value||value.id!==body.id||!Array.isArray(value.points)||!Number.isInteger(value.version))throw new Error('路线保存响应不完整，请核对服务器版本')
      if (!samePointActions(body.points, value.points)) throw new Error('返回的点位动作与提交内容不一致，已中止地图绑定，请读取服务器版本核对')
      return value
    }, false, 'routes', {routeId:body.id,revision:body.version,mapKey:key})
    if(!result.ok)return null
    load(result.value);state.mapKey=key
    store.routes.invalidate()
    store.routes.accept([...(store.routes.data||[]).filter(route=>route.id!==result.value.id),result.value])
    if (!current()) {
      state.error='路线已保存，操作已中止。请核对所属地图后单独补绑'
      return null
    }
    const bound=await bindMap(current,revision)
    if(!bound&&state.error)state.error=`路线已在 GOS 保存，${state.error}，可重试「保存所属地图」`
    return bound ? result.value : null
  }
  async function bindMap(operation?: () => boolean, expectedRevision?: string) {
    const draft=state.draft
    const mapKey=state.mapKey
    const revision=expectedRevision ?? catalog.value?.revisions?.[mapKey]
    if(!draft||state.isNew||state.binding)return false
    if (!revision || revision !== catalog.value?.revisions?.[mapKey]) {state.error='地图修订缺失或已变化，请刷新后重新核对';return false}
    if(!operation && state.dirty){state.error='请先保存或放弃点位修改，再单独补绑';return false}
    const issues = routeIssues(draft)
    if(issues.length){state.error=issues.join('。');return false}
    const reason=store.configurationBlock()
    if(reason||!hasMap.value){state.error=reason||'106 地图暂不可用';return false}
    const current=operation ?? store.beginOperation()
    state.binding=true;state.error='';state.message=''
    try {
      // A previous PUT may have committed even if its response was lost. Read both
      // sides before repairing, and never recreate or overwrite the saved route.
      if (!operation) {
        await store.refreshFresh()
        if (!current() || state.draft !== draft || state.mapKey !== mapKey) return false
        if (store.routes.stale || store.routeMaps.stale || !Array.isArray(store.routeMaps.data)
          || !hasMap.value || store.routes.data?.find(route=>route.id===draft.id)?.version !== draft.version) {
          throw new Error('服务器路线或地图已变化，请重新读取版本后核对')
        }
        if (catalog.value?.revisions?.[mapKey] !== revision) throw new Error('地图修订已变化，请重新核对')
        if (matchesRouteBinding(draft,store.routeMaps.data,mapKey,revision)) {
          state.message='已读回一致的所属地图，无需重复保存'
          return true
        }
        if (!window.confirm(`确认将已保存的路线「${draft.name}」V${draft.version} 绑定至地图「${mapKey}」当前修订？请先核对点位与原图。`)) return false
      }
      if (!current() || state.draft !== draft || state.mapKey !== mapKey || !hasMap.value) return false
      if (catalog.value?.revisions?.[mapKey] !== revision) throw new Error('地图修订已变化，请重新核对')
      await store.bindRouteMap(draft,mapKey,revision,current)
      if (catalog.value?.revisions?.[mapKey] !== revision) throw new Error('绑定后地图修订已变化，请重新核对')
      state.message='已核对路线所属地图'
      return true
    } catch(error) {
      state.error=error instanceof Error?error.message:String(error)
      return false
    } finally {state.binding=false}
  }
  async function deleteRoute(){
    const draft=state.draft;if(!draft||state.isNew)return
    const saved=store.routes.data?.find(route=>route.id===draft.id)
    if(store.routes.stale || !saved || saved.version!==draft.version || state.dirty){
      state.error='请先处理未保存的修改并核对已保存版本'
      return
    }
    const result=await store.writeConfiguration(()=>request('/api/routes/'+encodeURIComponent(draft.id),{method:'DELETE'}),false,'routes',{routeId:draft.id,revision:draft.version})
    if(result.ok){store.routes.invalidate();store.routes.accept((store.routes.data||[]).filter(route=>route.id!==draft.id));state.draft=null;state.dirty=false;state.adding=false;state.message='路线已删除'}
    return result.ok
  }
  return {state,preview,catalog,hasMap,load,create,changed,copyAsNew,addPoint,remove,move,save,bindMap,deleteRoute}
}
export const routeEditorKey:InjectionKey<ReturnType<typeof createRouteEditor>>=Symbol('route-editor')
