<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { CircleCheck, FilePenLine, RefreshCw, Video } from 'lucide-vue-next'
import { consoleKey } from './store'
import { useSettingsForm } from './useSettingsDrafts'

const props = defineProps<{kind: 'detection' | 'rfid'; now?: number}>()
const emit = defineEmits<{ preview: [] }>()
const store = inject(consoleKey)!
const reloadButton = ref<HTMLButtonElement>()
defineExpose({ focusReload() { reloadButton.value?.focus() } })
const form = useSettingsForm(props.kind)
const { state } = form
watch(() => props.now, now => { state.now = now ?? Date.now() }, { immediate: true })
const detection = props.kind === 'detection'
const applying = computed(() => state.writing || state.reading === 'preflight')
const verifying = computed(() => store.settingsOperation.uncertain && store.settingsOperation.kind === props.kind)
const status = computed(() => {
  if (applying.value) return state.writing ? '正在应用' + form.title : '正在核对最新设置'
  if (form.count) return '尚未应用 · ' + form.count + ' 项修改'
  if (state.readError) return state.latest ? '上次读取，当前未核实' : '当前设置未知'
  if (state.reading) return '正在读取' + form.title
  if (form.conflict) return '请核对设置变化'
  if (!state.latest || verifying.value) return '设置待核对'
  return '与已生效设置一致'
})
const latestLabel = computed(() => state.readError || state.reading ? '上次读取' : '已生效值')
const onOff = (value?: boolean) => value === undefined ? '未知' : value ? '开' : '关'
const changed = (key: string) => state.edit[key] !== state.base[key]
const remoteChange = (key: string) => state.latest && state.latest.values[key] !== state.base[key]
</script>

<template>
  <section class="settings-form" :class="{ automatic: !detection, comparing: form.conflict }"
    :aria-label="form.title">
    <header class="settings-heading">
      <strong class="draft-state" role="status" data-testid="settings-status"
        :class="{ warning: form.count || form.conflict || state.readError }">
        <FilePenLine v-if="form.count || form.conflict" :size="17" aria-hidden="true" />
        <CircleCheck v-else-if="state.latest && !state.readError && !state.reading && !verifying && !applying"
          :size="17" aria-hidden="true" />
        {{ status }}
      </strong>
      <button ref="reloadButton" type="button" data-testid="settings-reload" :disabled="applying || store.settingsOperation.pending || store.busy"
        @click="form.reload()">
        <RefreshCw :size="14" aria-hidden="true" />{{ state.reading === 'manual' ? '重新读取中…' : '重新读取' + form.title }}
      </button>
    </header>
    <p v-if="detection">这些开关影响平台检测和任务触发，不启动硬件推理，也不修改相机参数。</p>
    <p v-if="state.readError" class="form-error" role="alert" data-testid="settings-read-error">
      {{ state.readError }}<template v-if="state.latest">。保留上次读取值，当前未核实。</template>
    </p>
    <p v-if="state.error" class="form-error" role="alert">{{ state.error }}</p>
    <p v-else-if="state.message && !state.readError" class="form-message" role="status">{{ state.message }}</p>
    <p v-if="form.conflict && !state.mismatch" class="warning" role="alert" data-testid="settings-conflict">
      {{ form.title }}已在其他位置更改，请核对后再应用。
    </p>

    <div class="settings-grid">
      <div class="setting-row labels" aria-hidden="true">
        <span>设置项</span><span>{{ state.mismatch ? '提交值' : '编辑值' }}</span>
        <span v-if="form.conflict">原基准</span><span>{{ latestLabel }}</span>
        <span v-if="detection">检测端</span>
      </div>
      <div v-for="{key, name, testId} in form.fields" :key="key"
        class="setting-row" :class="{ edited: changed(key), remote: remoteChange(key) }">
        <label class="setting-name" :for="testId">
          {{ name }}
          <span v-if="form.conflict && remoteChange(key)">服务端已变更</span>
          <span v-else-if="changed(key)">{{ form.conflict ? '我修改' : '已修改' }}</span>
        </label>
        <label v-if="state.latest" class="setting-switch">
          <input :id="testId" type="checkbox" :data-testid="testId" :aria-label="name" :disabled="form.disabled"
            :checked="state.edit[key]" @change="form.update(key, ($event.target as HTMLInputElement).checked)" />
          {{ onOff(state.edit[key]) }}
        </label>
        <span v-else class="setting-switch">未知</span>
        <span v-if="form.conflict" class="setting-base"><small>原基准</small>{{ onOff(state.base[key]) }}</span>
        <span class="setting-current" :data-testid="testId + '-current'">
          <small>{{ latestLabel }}</small>{{ onOff(state.latest?.values[key]) }}
        </span>
        <span v-if="detection" class="setting-ready" :class="{ warning: state.latest?.ready?.[key] === false }">
          <small v-if="key !== 'yolo'">检测端</small>
          {{ key === 'yolo' ? '—' : !state.latest ? '未知' : state.latest.ready?.[key] ? '可用' : '不可用' }}
        </span>
      </div>
    </div>
    <p v-if="detection && state.latest && !state.readError && (!state.latest.values.yolo || !state.edit.yolo)">
      {{ !state.latest.values.yolo ? '当前平台总开关已关闭' : '应用后将关闭平台总开关' }}，单路选择仍保留。
    </p>
    <p v-if="form.blocked && !applying && !verifying" class="warning" role="status">{{ form.blocked }}</p>
    <p v-if="form.count" class="draft-note">草稿仅在本标签页内保留，刷新后可能丢失。</p>
    <div class="settings-actions">
      <button v-if="form.conflict && !state.latest?.serverManaged && !state.readError" type="button"
        data-testid="settings-keep" :disabled="!!state.reading || state.writing" @click="form.resolve(true)">保留我的修改</button>
      <button type="button" data-testid="settings-apply" class="primary" :disabled="!form.canApply"
        @click="form.apply()">{{ state.writing ? '正在应用…' : detection ? '应用检测设置' : '应用自动 RFID 设置' }}</button>
      <button v-if="form.count || form.conflict" type="button" data-testid="settings-discard"
        :disabled="!!state.reading || state.writing" @click="form.resolve(false)">
        {{ form.conflict && !state.readError ? '采用当前生效值' : '放弃修改' }}
      </button>
    </div>

    <div v-if="detection" class="settings-preview">
      <button type="button" data-testid="settings-preview" @click="emit('preview')">
        <Video :size="16" aria-hidden="true" />查看检测预览
      </button>
      <p v-if="!state.latest || state.readError">当前生效值暂无法核实，预览不会应用本地修改。</p>
      <p v-else>预览显示所选检测源的当前画面，不会应用本地修改。门控状态以检测设置读回为准。</p>
    </div>
  </section>
</template>

<style scoped>
.settings-form {
  min-width: 0; color: var(--ui-text); background: var(--ui-surface);
  border: 1px solid var(--ui-line); border-radius: var(--ui-radius);
  padding: 16px 20px; line-height: 1.5; overflow-wrap: anywhere;
  container-type: inline-size;
}
.settings-form p { margin: 7px 0; color: var(--ui-muted); font-size: 13px; }
.settings-form p.form-message { color: var(--ui-info); }
.settings-form p.form-error { color: var(--ui-danger); }
.settings-heading, .settings-preview, .settings-actions, .draft-state {
  display: flex; align-items: center; gap: 10px;
}
.settings-heading { justify-content: space-between; flex-wrap: wrap; }
.draft-state { font-size: 14px; color: var(--ui-info); }
.settings-form button {
  display: inline-flex; flex-shrink: 0; gap: 7px; align-items: center; justify-content: center;
  min-height: 40px; padding: 8px 14px; font-size: 14px;
}
.settings-form .settings-heading button { min-height: 36px; font-size: 13px; }
.settings-grid { border-block: 1px solid var(--ui-line); margin-top: 12px; }
.setting-row {
  display: grid; grid-template-columns: minmax(0, 2fr) repeat(3, minmax(0,1fr));
  padding: 0 12px; align-items: center; gap: 8px; min-height: 45px;
}
.automatic .setting-row { grid-template-columns: minmax(0,2fr) repeat(2,minmax(0,1fr)); }
.comparing .setting-row { grid-template-columns: minmax(0,2fr) repeat(4,minmax(0,1fr)); }
.automatic.comparing .setting-row { grid-template-columns: minmax(0,2fr) repeat(3,minmax(0,1fr)); }
.setting-row + .setting-row { border-top: 1px solid var(--ui-line); }
.setting-row.labels { background: var(--ui-inset); color: var(--ui-muted); font-size: 12px; min-height: 32px; }
.setting-row small { display: none; }
.setting-row.edited, .setting-row.remote { background: var(--ui-warning-bg); }
.setting-name span { color: var(--ui-warning); font-size: 12px; margin-left: 8px; display: inline-block; }
.setting-switch { display: inline-flex; gap: 8px; align-items: center; min-height: 42px; }
.setting-switch input { width: 20px; height: 20px; margin: 0; cursor: pointer; }
.setting-switch input:disabled { cursor: not-allowed; }
.setting-current, .setting-base, .setting-ready { color: var(--ui-muted); }
.settings-actions { margin-top: 12px; flex-wrap: wrap; }
.settings-actions .primary { font-weight: 600; }
.settings-preview { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--ui-line); }
.settings-preview p { margin: 0; }
@container (max-width: 560px) {
  .setting-row.labels { display: none; }
  .settings-grid .setting-row + .setting-row {
    grid-template-columns: minmax(0, 1fr) auto; padding: 4px 8px 9px; gap: 0 12px;
  }
  .settings-grid .setting-row.labels + .setting-row { border-top: none; }
  .setting-switch { justify-content: flex-end; min-width: 60px; }
  .setting-base, .setting-current, .setting-ready { font-size: 12px; }
  .setting-base { grid-column: 1; grid-row: 3; }
  .setting-current { grid-column: 1; grid-row: 2; }
  .setting-ready { text-align: right; }
  .setting-row small { display: inline; margin-right: 5px; font: inherit; }
  .settings-preview { align-items: start; flex-direction: column; }
  .settings-form button { min-height: 44px; padding: 8px 10px; }
}
@media (max-width: 620px) {
  .settings-form { padding: 12px; }
}
</style>
