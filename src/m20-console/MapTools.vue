<script setup lang="ts">
import { computed, inject, onMounted, ref } from 'vue'
import PointCloudPreview from './PointCloudPreview.vue'
import { consoleKey } from './store'

const store=inject(consoleKey)!
defineEmits<{openMap:[]}>()
const candidate=ref(''),name=ref(''),pending=ref(false),localError=ref('')
const target=computed(()=>store.maps.data?.find(map=>map.id===candidate.value))
const cloudMapId=computed(()=>target.value?.id ?? store.maps.data?.find(map=>map.selected)?.id
  ?? store.maps.data?.find(map=>map.active)?.id)
const previewBlock=computed(()=>pending.value||store.configuration.pending||store.directOperation.pending||store.busy
  ? '操作正在进行，请等待结果'
  : store.configuration.uncertain||store.directOperation.uncertain ? '上次操作结果未知，请先核实'
  : store.maps.loading||store.maps.stale ? '地图列表未就绪，请刷新'
  : !target.value ? '请选择待操作地图' : '')
function block(operation:string) {
  if(pending.value)return '操作正在进行，请等待结果'
  const reason=store.mapOperationBlock(operation,['START','SAVE'].includes(operation)?undefined:candidate.value)
  if(reason)return reason
  if(['START','SAVE'].includes(operation))return ''
  if(!target.value)return '请选择待操作地图'
  if(operation==='RENAME'||operation==='DELETE') {
    if(target.value.active)return '机器人活动地图不可修改，请先切换地图'
    if(target.value.selected)return '当前预览地图不可修改，请先预览其他地图'
  }
  if(operation==='RENAME') {
    if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name.value)||name.value==='active')return '新名称须为 1–128 位字母数字，可含 . _ -，不能为 active'
    if(store.maps.data?.some(map=>map.id===name.value))return '该地图名称已存在'
  }
  return ''
}
const labels:Record<string,string>={START:'开始新建地图',SAVE:'停止建图并保存',SWITCH:'应用到机器人',RENAME:'重命名地图',DELETE:'删除地图（归档可恢复）'}
async function operate(operation:string) {
  if(block(operation))return
  const id=['START','SAVE'].includes(operation)?undefined:candidate.value
  const newName=operation==='RENAME'?name.value:undefined
  const detail=operation==='START'?'将启动厂家建图流程，请确保现场操作员知情。'
    :operation==='SAVE'?'将停止本次建图并保存，使用厂家自动名称，不会自动重命名。'
    :operation==='SWITCH'?'将改变机器人活动地图并重启定位服务，请核对现场区域。'
    :operation==='RENAME'?`新名称：${newName}。将修改权威地图目录，并刷新缓存。`
    :'归档可恢复，不会真实销毁地图。将同步归档机器人权威地图和本机旧缓存。'
  if(!window.confirm(`确认${labels[operation]}？${id?`\n地图：${id}`:''}\n${detail}`))return
  if(block(operation)||id!==(['START','SAVE'].includes(operation)?undefined:candidate.value)||newName!==(operation==='RENAME'?name.value:undefined))return
  localError.value='';pending.value=true
  try{await store.mapOperation(operation,id,newName)}catch(error){localError.value=error instanceof Error?error.message:'未获得确认结果，请核实状态'}
  finally{pending.value=false}
}
async function preview() {
  if(previewBlock.value)return
  const id=candidate.value
  pending.value=true;localError.value=''
  try{await store.selectMap(id)}catch(error){localError.value=error instanceof Error?error.message:'地图预览失败，请刷新'}
  finally{pending.value=false}
}
function refresh(){void store.refresh().catch(error=>{localError.value=error instanceof Error?error.message:'刷新失败'})}
onMounted(refresh)
</script>

<template>
  <section class="map-tools" aria-label="地图管理">
    <header><h2>地图管理</h2><button data-testid="map-open" @click="$emit('openMap')">打开主地图</button></header>
    <p class="map-help">预览只改变网页显示；应用地图才会改变机器人。</p>
    <p class="map-session" role="status">{{ store.mapSession.loading||store.mapSession.stale||!store.mapSession.data?'建图状态未知，请刷新核实':store.mapSession.data.mapping?'正在建图或状态待核实，请停止并保存':'当前未处于建图状态' }}</p>
    <p v-if="store.mapSession.error" class="map-error">{{ store.mapSession.error }}</p>
    <div class="map-action"><button data-testid="map-start" :disabled="!!block('START')" :title="block('START')" @click="operate('START')">开始新建地图</button><small v-if="block('START')">{{ block('START') }}</small></div>
    <div class="map-action"><button data-testid="map-save" :disabled="!!block('SAVE')" :title="block('SAVE')" @click="operate('SAVE')">停止建图并保存</button><small v-if="block('SAVE')">{{ block('SAVE') }}</small></div>
    <div class="map-section">
      <label>待操作地图<select v-model="candidate" data-testid="map-candidate" :disabled="pending||store.configuration.pending"><option value="">请选择地图，不自动切换预览</option><option v-for="map in store.maps.data" :key="map.id" :value="map.id">{{ map.id }}{{ map.active?' · 机器人活动':'' }}{{ map.selected?' · 当前预览':'' }}</option></select></label>
      <p v-if="store.maps.error" class="map-error">{{ store.maps.error }}</p><p v-if="!store.maps.loading&&!store.maps.data?.length" class="map-help">暂无可用地图</p>
      <div class="map-action"><button data-testid="map-preview" :disabled="!!previewBlock" :title="previewBlock" @click="preview">预览（不改变机器人）</button><small v-if="previewBlock">{{ previewBlock }}</small></div>
      <div class="map-action"><button data-testid="map-switch" :disabled="!!block('SWITCH')" :title="block('SWITCH')" @click="operate('SWITCH')">应用到机器人</button><small v-if="block('SWITCH')">{{ block('SWITCH') }}</small></div>
    </div>
    <PointCloudPreview :map-id="cloudMapId" />
    <div class="map-section">
      <label>新地图名称<input v-model="name" data-testid="map-name" maxlength="128" autocomplete="off" spellcheck="false" placeholder="例如 yard-2026" :disabled="pending||store.configuration.pending"></label>
      <div class="map-action"><button data-testid="map-rename" :disabled="!!block('RENAME')" :title="block('RENAME')" @click="operate('RENAME')">重命名地图</button><small v-if="block('RENAME')">{{ block('RENAME') }}</small></div>
      <div class="map-action"><button class="archive-button" data-testid="map-delete" :disabled="!!block('DELETE')" :title="block('DELETE')" @click="operate('DELETE')">删除地图（归档可恢复）</button><small v-if="block('DELETE')">{{ block('DELETE') }}</small></div>
      <p class="map-help">活动地图及当前预览地图不可重命名或删除。删除将归档权威地图与旧缓存；恢复需维护人员核实后操作。</p>
    </div>
    <p v-if="pending||store.configuration.pending" role="status">等待操作结果，请勿重复提交…</p>
    <p v-if="store.configuration.uncertain" class="map-error" role="alert">操作结果未知，请现场核实，不自动重试。</p>
    <p v-if="localError||store.configuration.error" class="map-error" role="alert">{{ localError||store.configuration.error }}</p>
    <p v-if="store.configuration.message" role="status">{{ store.configuration.message }}</p>
    <p v-if="store.directOperation.error" class="map-error" role="alert">{{ store.directOperation.error }}</p>
    <p v-if="store.directOperation.uncertain" class="map-error" role="alert">直接控制结果未知，请先核实机器人状态。</p>
    <p v-if="store.directOperation.message" role="status">{{ store.directOperation.message }}</p>
    <button class="map-refresh" :disabled="store.refreshing||pending" @click="refresh">刷新地图与状态</button>
  </section>
</template>

<style scoped>
.map-tools{color:var(--ui-text,#dce8f2);min-width:0;font-size:13px;line-height:1.65}.map-tools header{display:flex;align-items:center;justify-content:space-between;gap:8px}.map-tools h2{font-size:16px}.map-tools button,.map-tools input,.map-tools select{min-height:44px;max-width:100%;font:inherit}.map-tools button{white-space:normal;overflow-wrap:anywhere}.map-tools header button{font-size:12px;padding:8px}.map-help,.map-action small{color:var(--ui-muted,#95aabd);font-size:12px;overflow-wrap:anywhere}.map-session{padding:10px;background:var(--ui-inset,#172735);border-left:3px solid var(--ui-accent,#4ac9b5)}.map-action{margin:10px 0;display:grid;gap:4px}.map-action button{text-align:left;width:100%}.map-section{border-top:1px solid var(--ui-line,#344553);margin-top:16px;padding-top:16px}.map-tools label{display:grid;gap:7px}.map-tools select,.map-tools input{width:100%;min-width:0;border:1px solid var(--ui-line,#466073);border-radius:5px;padding:8px;background:var(--ui-surface,#152431);color:inherit}.map-error{color:var(--ui-danger,#f2ab94);overflow-wrap:anywhere}.archive-button{border-color:var(--ui-danger-line,#9c6857)}.map-refresh{width:100%;margin-top:8px}
</style>
