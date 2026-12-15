<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { telemetryIssue } from './deviceDiagnostics'
import { consoleKey } from './store'

const store = inject(consoleKey)!
const pending = computed(() => store.pendingLaunch)
const checking = ref(false)
const lastIdleKey = ref('')
const message = ref('')
const canCheck = computed(() => !checking.value && !!pending.value && store.canCheckLaunch(pending.value.key))
const reviewIssue = computed(() => store.launchTargetChanged()
  ? '设备、后端标识或版本已变化，请在原部署核对未决请求。'
  : telemetryIssue(store, store.now))
const canDismiss = computed(() => !reviewIssue.value && canCheck.value && pending.value?.key === lastIdleKey.value
  && !store.task.stale && store.task.data === null && store.now - store.task.updatedAt < 15000)
watch(() => pending.value?.key, () => {
  lastIdleKey.value = ''
  message.value = ''
}, { flush: 'sync' })

async function review() {
  const key = pending.value?.key
  if (!key || !canCheck.value) return
  checking.value = true
  lastIdleKey.value = ''
  message.value = ''
  try {
    const task = await store.checkLaunch(key)
    if (pending.value?.key !== key) return
    if (!task) lastIdleKey.value = key
    message.value = task
      ? `当前任务「${task.route?.name || task.id}」无法直接关联原请求，请核对任务记录。`
      : '未读取到活动任务，无法确认上次启动结果。请由授权人员核对原请求、任务记录和设备状态。'
  } catch (reason) {
    message.value = reason instanceof Error ? reason.message : String(reason)
  } finally { checking.value = false }
}

async function dismiss() {
  const key = pending.value?.key
  if (!key || !canDismiss.value || !window.confirm(
    `已由授权人员核对原请求 ${key}、当前任务和设备实际状态？本操作只解除本地等待，不会重发、取消或确认任务。`,
  )) return
  checking.value = true
  lastIdleKey.value = ''
  try {
    message.value = await store.dismissLaunch(key, true)
      ? '已人工解除本地等待。此前请求结果仍以设备和服务端记录为准。'
      : '任务状态已变化或无法验证，请重新核对原请求。'
  } catch (reason) {
    message.value = reason instanceof Error ? reason.message : String(reason)
  } finally { checking.value = false }
}
</script>

<template>
  <section v-if="pending || message" class="pending-review" aria-label="上次启动请求">
    <template v-if="pending">
      <strong>{{ store.busy ? '正在等待启动结果' : '启动结果待核对' }}</strong>
      <span>{{ pending.mode }} · {{ pending.routeId }} · 请求号 {{ pending.key }}</span>
      <span v-if="reviewIssue" role="status">{{ reviewIssue }}</span>
      <span>尚未验证原请求去重能力，已禁用重发。</span>
      <button type="button" :disabled="!canCheck" @click="review">
        {{ checking ? '正在核对任务状态…' : '核对任务状态（只读）' }}
      </button>
      <button v-if="canDismiss" type="button" @click="dismiss">已人工核对，解除本地等待</button>
    </template>
    <p v-if="message" role="status">{{ message }}</p>
  </section>
</template>

<style scoped>
.pending-review {
  display: grid;
  gap: 6px;
  margin-block: 8px;
  padding: 10px;
  border: 1px solid var(--line, var(--ui-line));
  border-radius: 8px;
  font-size: .8rem;
  overflow-wrap: anywhere;
}
.pending-review button {
  padding: 8px;
  color: inherit;
  border: 1px solid currentColor;
  border-radius: 6px;
  background: transparent;
}
.pending-review button:disabled { opacity: .6; }
</style>
