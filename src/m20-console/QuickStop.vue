<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import { request, requestId } from './api'
import { consoleKey } from './store'

const store = inject(consoleKey)!
const pending = ref(false)
const error = ref('')
const message = ref('')
const lastRequest = ref('')
const blocked = computed(() => store.health.data?.controlEnabled === false ? '后端控制开关未开启，停止请求不可用' : '')

async function stop() {
  if (pending.value || blocked.value) return
  pending.value = true
  error.value = ''; message.value = ''
  const key = lastRequest.value = requestId()
  try {
    const reply = await request<{ accepted: boolean; rawErrorCode?: string | null }>('/api/robot/actions', {
      method: 'POST', headers: { 'X-Request-Id': key }, body: JSON.stringify({ action: 'SOFT_STOP' }),
    })
    if (!reply || typeof reply.accepted !== 'boolean') throw new Error('停止响应格式异常')
    if (reply.accepted) message.value = '停止请求已接受，观察设备反馈；不代表设备已物理停止。'
    else error.value = `停止请求被拒绝：${reply.rawErrorCode || '后端未提供原因'}。请观察设备并使用现场急停。`
  } catch (reason) {
    error.value = `${reason instanceof Error ? reason.message : String(reason)}。停止结果未知，请观察设备并使用现场急停。`
  } finally { pending.value = false }
}
</script>

<template>
  <div class="quick-stop">
    <button type="button" class="quick-stop-button" :disabled="pending || !!blocked" :title="blocked || '下发软件停止请求；不能替代现场急停'" @click="stop">{{ pending ? '停止请求中…' : '■ 停止' }}</button>
    <div v-if="error || message || blocked" class="stop-feedback" :class="{ 'has-error': error || blocked }" :role="error || blocked ? 'alert' : 'status'">
      <span>{{ error || blocked || message }}</span><small v-if="lastRequest">请求编号：{{ lastRequest }}</small>
    </div>
  </div>
</template>

<style scoped>
.quick-stop{position:relative;flex-shrink:0;margin-right:12px}.quick-stop-button{min-width:94px;min-height:44px;background:#5c2b30;border:1px solid #c27a7f;color:#ffe3e4;font-weight:700;padding:8px 14px}.quick-stop-button:hover:not(:disabled){background:#783a40}.stop-feedback{position:absolute;right:0;top:50px;width:min(380px,calc(100vw - 30px));padding:14px;border:1px solid #43818a;background:#18343b;color:#c5eff1;font-size:12px;line-height:1.6;box-shadow:0 8px 24px #0007;z-index:30}.stop-feedback.has-error{border-color:#a56860;background:#39272a;color:#ffd2bc}.stop-feedback small{display:block;font-size:10px;overflow-wrap:anywhere;color:#b4c3cc;margin-top:6px}@media(max-width:600px){.quick-stop{margin-right:0}.quick-stop-button{min-width:74px;padding:8px}.stop-feedback{right:-48px}}
</style>
