<script setup lang="ts">
import { ref, watch } from 'vue'
import { hasChanges, personFields, type PersonDraft } from './personnel'

const props = defineProps<{
  value: PersonDraft
  readonly: boolean
  disabled: boolean
  saving: boolean
}>()
const emit = defineEmits<{ save: [value: PersonDraft]; change: [value: PersonDraft] }>()
const draft = ref(personFields(props.value))
const nameInput = ref<HTMLInputElement>()
watch(() => props.value, value => {
  if (hasChanges(value, draft.value)) draft.value = personFields(value)
})
watch(draft, (value, previous) => {
  if (value === previous) emit('change', personFields(value))
}, { deep: true, flush: 'sync' })
defineExpose({ focusName: () => nameInput.value?.focus({ preventScroll: true }) })
</script>

<template>
  <form class="personnel-fields personnel-editor" @submit.prevent="emit('save', personFields(draft))">
    <label>姓名 *<input ref="nameInput" name="person-name" v-model="draft.name" required maxlength="100"
      :disabled="readonly"></label>
    <label>工号<input v-model="draft.employeeNo" maxlength="80" :disabled="readonly"
      placeholder="可后补，填写后唯一"></label>
    <label>所属单位<input v-model="draft.organization" maxlength="160" :disabled="readonly"></label>
    <label>部门<input v-model="draft.department" maxlength="160" :disabled="readonly"></label>
    <label class="personnel-wide">备注<textarea v-model="draft.notes" maxlength="1000" rows="3" :disabled="readonly"></textarea></label>
    <label class="personnel-wide personnel-active">
      <input type="checkbox" v-model="draft.active" :disabled="readonly">
      在岗／启用（停用不自动解绑卡或删除照片）
    </label>
    <button v-if="!readonly" class="primary" data-testid="people-save" :disabled="disabled || !draft.name.trim()">
      {{ saving ? '正在保存资料' : '保存档案' }}
    </button>
  </form>
</template>
