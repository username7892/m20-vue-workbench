<script setup lang="ts">
import {reactive,watch} from 'vue'
import {emptyPerson,type PersonDraft} from './personnel'
const props=defineProps<{value:PersonDraft|null;busy:boolean;readonly?:boolean}>()
const emit=defineEmits<{save:[value:PersonDraft];change:[value:PersonDraft]}>()
const draft=reactive(emptyPerson())
watch(()=>props.value,value=>Object.assign(draft,value||emptyPerson()),{immediate:true})
watch(draft,()=>emit('change',{...draft}),{deep:true})
</script>
<template>
  <form class="personnel-fields" @submit.prevent="emit('save',{...draft})">
    <label>姓名 *<input name="person-name" v-model="draft.name" required maxlength="100" :disabled="readonly||busy"></label>
    <label>工号<input v-model="draft.employeeNo" maxlength="80" :disabled="readonly||busy" placeholder="可后补，填写后唯一"></label>
    <label>所属单位<input v-model="draft.organization" maxlength="160" :disabled="readonly||busy"></label>
    <label>部门<input v-model="draft.department" maxlength="160" :disabled="readonly||busy"></label>
    <label>备注<textarea v-model="draft.notes" maxlength="1000" :disabled="readonly||busy"></textarea></label>
    <label><input type="checkbox" v-model="draft.active" :disabled="readonly||busy"> 在岗／启用（停用不自动解绑卡或删除照片）</label>
    <button v-if="!readonly" data-testid="people-save" :disabled="busy||!draft.name.trim()">{{busy?'保存中':'保存档案'}}</button>
  </form>
</template>
