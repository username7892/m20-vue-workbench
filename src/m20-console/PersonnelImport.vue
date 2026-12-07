<script setup lang="ts">
import {ref} from 'vue'
import type {PersonnelApi} from './personnel'
const props=defineProps<{api:PersonnelApi}>();const emit=defineEmits<{done:[]}>()
const preview=ref<{id:string;created:number;updated:number;errors:{line:number;message:string}[];errorCount:number}|null>(null)
const busy=ref(false),message=ref('')
async function upload(event:Event){const file=(event.target as HTMLInputElement).files?.[0];if(!file)return
  preview.value=null;busy.value=true;message.value='';const body=new FormData();body.append('file',file)
  try{preview.value=await props.api.request('/api/personnel/imports/preview','POST',body)}catch(e){message.value=(e as Error).message}finally{busy.value=false}}
async function commit(){if(!preview.value||!confirm('确认提交这批人员？不会按同名自动合并。'))return
  busy.value=true;try{await props.api.request(`/api/personnel/imports/${preview.value.id}/commit`,'POST',{});message.value='导入完成';preview.value=null;emit('done')}catch(e){message.value=(e as Error).message}finally{busy.value=false}}
</script>
<template><section class="personnel-card"><h3>批量登记</h3><p>UTF-8 CSV，最多10000行／10MiB。先预览再提交；工号为空按新人员登记。</p>
  <p>表头：name,employeeNo,department,organization,epc,notes</p>
  <input type="file" accept=".csv,text/csv" :disabled="busy" @change="upload"><p role="status">{{message}}</p>
  <div v-if="preview"><p>新增 {{preview.created}} · 更新 {{preview.updated}} · 错误 {{preview.errorCount}}</p>
    <ul><li v-for="(error,i) in preview.errors" :key="i">第{{error.line}}行：{{error.message}}</li></ul>
    <button :disabled="busy||preview.errorCount>0" @click="commit">确认导入</button></div>
</section></template>
