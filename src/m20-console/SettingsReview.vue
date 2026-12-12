<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import { consoleKey } from './store'
import { useSettingsRecheck } from './useSettingsDrafts'

const props = defineProps<{ kind: 'detection' | 'rfid' | 'sensors'; now: number }>()
const emit = defineEmits<{ review: [view: 'rfid' | 'm20-settings']; locate: [] }>()
const store = inject(consoleKey)!
const recheck = useSettingsRecheck()
const operation = store.settingsOperation
const target = computed(() => operation.kind === 'detection' ? 'm20-settings' : 'rfid')
const samePage = computed(() => props.kind === (operation.kind === 'scan' ? 'rfid' : operation.kind))
const label = computed(() => operation.kind === 'scan' ? '一次读卡' : operation.kind === 'rfid' ? '自动扫描设置' : '检测设置')
const releasing = ref(false)
const releaseError = ref('')
const released = ref(false)
let disposed = false
onBeforeUnmount(() => { disposed = true })
watch(() => operation.version, () => {
  released.value = false
  releaseError.value = ''
})
const releasable = computed(() => {
  void props.now
  return store.canReleaseSettings()
})
function flag(source: unknown, path: string[]) {
  let value = source
  for (const key of path) {
    if (!value || typeof value !== 'object') return '未提供'
    value = (value as Record<string, unknown>)[key]
  }
  return value === true ? '开' : value === false ? '关' : '未提供'
}
const comparison = computed(() => {
  const fields = operation.kind === 'rfid'
    ? [['自动扫描', 'enabled'], ['后台管理', 'serverManaged']]
    : [['平台检测总开关', 'yolo'], ['前摄', 'cameras', 'front'], ['后摄', 'cameras', 'rear'], ['微光', 'cameras', 'lowlight']]
  return fields.map(([name, ...keys]) => ({
    name, sent: flag(operation.payload, keys), actual: flag(operation.checkedValue, keys),
  }))
})

async function release() {
  const { kind, version, requestId, checkedValue } = operation
  if (releasing.value || (kind !== 'rfid' && kind !== 'detection') || !store.canReleaseSettings()) return
  const current = () => !disposed && version === operation.version && requestId === operation.requestId &&
    checkedValue === operation.checkedValue && store.canReleaseSettings()
  if (!window.confirm('已核对上次提交和当前读数？解除仅清除本地等待，不代表提交成功，也不会重发。')) return
  releasing.value = true
  releaseError.value = ''
  try {
    // The modal can outlive a manual check. A silent read can only revoke it.
    if (current() && await recheck(kind) && current() && store.releaseSettings(true)) {
      released.value = true
    } else {
      releaseError.value = '未解除等待，请重新读取并核对当前设置。'
    }
  } finally { releasing.value = false }
}
</script>

<template>
  <aside v-if="(operation.uncertain && !(operation.kind === 'scan' && samePage)) || (operation.pending && !samePage)" class="review" aria-label="未决操作核对">
    <p v-if="!operation.kind || !['detection', 'rfid', 'scan'].includes(operation.kind) || !operation.requestId" role="alert">上次操作记录不完整，请人工核对。为避免重复提交，已保留等待。</p>
    <template v-else-if="!samePage">
      <strong>{{ label }}{{ operation.pending ? '正在提交' : '结果待核对' }}</strong>
      <button type="button" @click="emit('review', target)">前往{{ target === 'rfid' ? 'RFID 管理' : '检测设置' }}核对</button>
    </template>
    <template v-else>
      <strong>{{ releasable ? '请核对' + label + '的提交值与当前读数' : '应用结果待核对，请重新读取' + label + '，勿重复提交' }}</strong>
      <p>请求编号 {{ operation.requestId }}</p>
      <table>
        <thead><tr><th>设置项</th><th>上次提交</th><th>当前读取</th></tr></thead>
        <tbody><tr v-for="row in comparison" :key="row.name">
          <th scope="row">{{ row.name }}</th><td>{{ row.sent }}</td>
          <td>{{ releasable ? row.actual : '待核对' }}</td>
        </tr></tbody>
      </table>
      <button v-if="releasable" type="button" data-testid="settings-release" :disabled="releasing" @click="release">
        {{ releasing ? '复核中…' : '已人工核对，解除等待' }}
      </button>
      <p v-else>请手动重新读取，核对结果 15 秒内有效。</p>
      <button v-if="!releasable && kind === 'rfid'" type="button" @click="emit('locate')">定位到自动扫描设置</button>
      <p v-if="releaseError" role="alert">{{ releaseError }}</p>
    </template>
  </aside>
  <p v-else-if="released" class="released" role="status">已解除本地等待，未重发原请求。</p>
</template>

<style scoped>
.review { padding: 12px 16px; font-size: 14px; line-height: 1.5; background: var(--ui-warning-bg); border-inline-start: 3px solid var(--ui-warning); border-radius: 6px; color: var(--ui-text); overflow-wrap: anywhere; }
strong { display: block; color: var(--ui-warning); }
p { margin: 5px 0 0; }
table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 13px; }
th, td { text-align: start; padding: 5px 8px; border-bottom: 1px solid var(--ui-line); }
.review tbody th { color: var(--ui-text); background: transparent; }
.released { color: var(--ui-accent); font-size: 14px; }
button { min-height: 44px; margin-top: 8px; padding: 8px 12px; cursor: pointer; font: inherit; }
</style>
