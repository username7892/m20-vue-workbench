<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { permissionDenied, uncertainWrite, validId, type PersonnelApi } from './personnel'

interface Preview {
  id: string
  created: number
  updated: number
  errors: { line: number; message: string }[]
  errorCount: number
}
const props = defineProps<{ api: PersonnelApi; disabled: boolean }>()
const emit = defineEmits<{ done: []; committing: [boolean] }>()
const preview = ref<Preview | null>(null)
const reading = ref(false), submitting = ref(false), message = ref('')
const controller = new AbortController()
onBeforeUnmount(() => controller.abort())

function validPreview(result: Preview) {
  return !!result && [result.created, result.updated, result.errorCount].every(n => Number.isSafeInteger(n) && n >= 0)
    && Array.isArray(result.errors) && result.errors.every(error => Number.isSafeInteger(error?.line) && typeof error.message === 'string')
    && (result.errorCount > 0 || result.errors.length > 0 || validId(result.id))
}
async function upload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file || reading.value || submitting.value || props.disabled) return
  input.value = ''
  preview.value = null
  message.value = ''
  if (file.size > 10 * 1024 * 1024) { message.value = '文件不能超过 10 MiB'; return }
  reading.value = true
  const body = new FormData()
  body.append('file', file)
  try {
    const result = await props.api.request<Preview>('/api/personnel/imports/preview', 'POST', body, controller.signal)
    if (controller.signal.aborted) return
    if (!validPreview(result)) throw new Error('无法核实导入预览')
    preview.value = result
  } catch (error) {
    if (!controller.signal.aborted) message.value = permissionDenied(error) ? '无权预览批量登记' : '导入预览失败，请核对文件后重试'
  } finally {
    if (!controller.signal.aborted) reading.value = false
  }
}
async function commit() {
  const current = preview.value
  if (props.disabled || submitting.value || reading.value || !current || current.errorCount || current.errors.length) return
  if (!window.confirm('确认提交这批人员？不会按同名自动合并。')) return
  submitting.value = true
  emit('committing', true)
  try {
    await props.api.request(`/api/personnel/imports/${encodeURIComponent(current.id)}/commit`, 'POST', {}, controller.signal)
    if (controller.signal.aborted) return
    message.value = '导入完成'
    preview.value = null
    emit('done')
  } catch (error) {
    if (controller.signal.aborted) return
    if (uncertainWrite(error)) {
      preview.value = null
      message.value = '导入结果待核对，请先查询人员列表，勿重复提交'
    } else {
      message.value = permissionDenied(error) ? '无权提交批量登记' : '导入未完成，请核对后重试'
    }
  } finally {
    if (!controller.signal.aborted) {
      submitting.value = false
      emit('committing', false)
    }
  }
}
</script>

<template>
  <section class="personnel-card">
    <h2>批量登记</h2>
    <p>UTF-8 CSV，最多 10000 行，文件不超过 10 MiB。工号为空按新人员登记。</p>
    <p>表头为 name,employeeNo,department,organization,epc,notes</p>
    <input type="file" accept=".csv,text/csv" aria-label="选择登记文件"
      :disabled="disabled || reading || submitting" @change="upload">
    <p role="status">{{ reading ? '正在读取导入预览' : submitting ? '正在提交导入' : message }}</p>
    <div v-if="preview">
      <p>新增 {{ preview.created }} · 更新 {{ preview.updated }} · 错误 {{ preview.errorCount }}</p>
      <ul><li v-for="(error, i) in preview.errors" :key="i">第 {{ error.line }} 行，{{ error.message }}</li></ul>
      <button :disabled="disabled || reading || submitting || preview.errorCount > 0 || preview.errors.length > 0"
        @click="commit">确认导入</button>
    </div>
  </section>
</template>
