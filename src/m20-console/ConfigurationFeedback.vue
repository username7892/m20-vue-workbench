<script setup lang="ts">
import { inject,ref } from 'vue'
import { consoleKey } from './store'
import { request } from './api'
import type { Route,PatrolSchedule,MapOption } from './types'
const store=inject(consoleKey)!,reading=ref(false),data=ref<unknown>(null),error=ref(''),checkedScope=ref('')
async function read(){
  if(store.configuration.pending||reading.value)return
  const scope=store.configuration.scope;reading.value=true;error.value='';data.value=null
  try{
    if(scope==='routes'){const value=await request<Route[]>('/api/routes');if(!Array.isArray(value))throw new Error('路线读回无效');store.routes.accept(value);data.value=value}
    else if(scope==='schedule'){const value=await request<PatrolSchedule>('/api/patrol/schedule');if(!value||typeof value.enabled!=='boolean'||typeof value.state!=='string')throw new Error('计划读回无效');store.schedule.accept(value);data.value=value}
    else if(scope==='map-preview'){const value=await request<MapOption[]>('/api/map/available');if(!Array.isArray(value)||!value.some(map=>map.selected))throw new Error('地图读回无效');store.maps.accept(value);data.value=value}
    else if(scope==='dock-coordinates'){const value=await request<{coordinates:{revision:number;requiresConfirmation:boolean}}>('/api/dock-coordinates');if(!value?.coordinates||!Number.isSafeInteger(value.coordinates.revision)||typeof value.coordinates.requiresConfirmation!=='boolean')throw new Error('充电坐标读回无效');data.value=value}
    else if(scope.startsWith('dock:')){const id=scope.slice(5);if(!/^\d+$/.test(id))throw new Error('桩位编号无效');const value=await request('/api/dock-calibrations/'+id);data.value=value??{message:'服务器当前未标定该地图桩位'}}
    else throw new Error('未知来源的旧记录，请联系现场核对后再使用独立会话，不会自动解除')
    checkedScope.value=scope
  }catch(reason){error.value=reason instanceof Error?reason.message:String(reason)}finally{reading.value=false}
}
function release(){if(data.value&&checkedScope.value===store.configuration.scope&&window.confirm('确认已核对下方服务器只读结果？\n解除等待不表示原请求成功，不会重发请求。路线草稿仍需重新加载核对。'))store.confirmConfigurationRead(true,checkedScope.value)}
</script>
<template><section v-if="store.configuration.uncertain" class="configuration-feedback" role="alert"><strong>配置结果未确认 · {{ store.configuration.scope }}</strong><span>{{ store.configuration.error }}</span><button :disabled="reading||store.busy" @click="read">读取对应服务器状态（不重发）</button><details v-if="data" open><summary>服务器只读结果，请核对</summary><pre>{{ JSON.stringify(data,null,2) }}</pre><button @click="release">已核对，解除保存等待</button></details><span v-if="error">{{ error }}</span></section></template>
