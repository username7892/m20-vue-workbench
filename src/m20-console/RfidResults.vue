<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, shallowRef } from 'vue'
import { consoleKey } from './store'
import { formatRfidTime } from './rfidFeedback'
import type { RfidDetail } from './rfidAccess'

const props = defineProps<{ waiting: boolean; canBind: boolean; now: number }>()
const emit = defineEmits<{ personnel: []; identity: [username: string | null] }>()
const store = inject(consoleKey)!
const resource = store.rfid
const reading = computed(() => resource.data)
const detail = shallowRef<RfidDetail | null>(null)
// Preserve column positions and keyboard focus during a poll, never a previous name or EPC.
const placeholders = shallowRef<boolean[] | null>(null)
const permission = ref('正在核实明细权限')
const login = ref(false)
const unsubscribe = store.observeRfidDetails((value, access) => {
  if (value || access?.notice) placeholders.value = null
  else if (detail.value) {
    const { canBind, rows } = detail.value
    placeholders.value = rows.map(row => canBind && row.unregistered)
  }
  detail.value = value
  if (!access) return
  permission.value = access.notice
  login.value = access.username === null
  if (access.username !== undefined) emit('identity', access.username)
})
onBeforeUnmount(unsubscribe)

const stale = computed(() => resource.stale || !!resource.error || props.now - resource.updatedAt >= 15000)
const previous = computed(() => reading.value && (stale.value ||
  ((reading.value.rows.length > 0 || reading.value.status === 'NO_TAG_DETECTED') && (!reading.value.online || props.waiting))))
const detailColumns = computed(() => !!detail.value || (!!placeholders.value && !stale.value))
function showAction(index: number) {
  return detail.value ? detail.value.canBind && detail.value.rows[index]?.unregistered : placeholders.value?.[index]
}
const actions = computed(() => props.canBind && !props.waiting && !stale.value &&
  reading.value?.rows.some((_, index) => showAction(index)))
function personnel(index: number) {
  if (actions.value && detail.value?.canBind && detail.value.rows[index]?.unregistered && Date.now() - resource.updatedAt < 15000) emit('personnel')
}
</script>

<template>
  <section class="rfid-results" id="rfid-results" tabindex="-1" aria-label="读卡结果" data-testid="settings-rfid-reading">
    <header>
      <h3>{{ previous ? '上次上报' : '最近一次上报' }}</h3>
      <strong v-if="reading?.summary" data-testid="rfid-summary" role="status">{{ reading.summary }}</strong>
    </header>
    <p v-if="resource.error" class="caution" role="alert">{{ resource.error }}，请刷新读卡状态</p>
    <p v-else-if="!reading" role="status">正在读取上报…</p>
    <template v-if="reading">
      <p v-if="previous" class="caution" role="status">{{ waiting ? '上次上报，等待本次结果' : '上次读数已过期，等待新上报' }}</p>
      <p v-if="reading.message" :class="{ caution: reading.incomplete || reading.status === 'ERROR' }">{{ reading.message }}</p>
      <div class="report-meta" v-if="reading.receivedAt || reading.rows.length">
        <span>服务端接收 {{ formatRfidTime(reading.receivedAt) }}</span>
        <span v-if="reading.skew" class="caution">设备时间偏差或上传延迟，请核对时钟</span>
      </div>
      <table v-if="reading.rows.length" aria-label="标签明细">
        <thead><tr>
          <th scope="col">{{ detailColumns ? '标签 EPC' : '标签序号' }}</th><th scope="col">登记状态</th>
          <th v-if="detailColumns" scope="col">人员</th><th scope="col">设备采集时间</th>
          <th scope="col">统计说明</th><th v-if="actions" scope="col">操作</th>
        </tr></thead>
        <tbody>
          <tr v-for="(row, index) in reading.rows" :key="index" data-testid="rfid-row">
            <td :data-label="detailColumns ? '标签 EPC' : '标签序号'">
              <code v-if="detail">{{ detail.rows[index]?.rawEpc || '未提供' }}</code>
              <span v-else>标签 {{ index + 1 }}</span>
            </td>
            <td data-label="登记状态"><span class="registration" :class="{ known: row.status === '已登记', caution: row.status === '登记状态待核对' }">{{ row.status }}</span></td>
            <td v-if="detailColumns" data-label="人员">{{ detail?.rows[index]?.name || '—' }}</td>
            <td data-label="设备采集时间">
              <span v-if="row.sharedTime">批次采集 </span>{{ formatRfidTime(row.observedAt) }}
              <span v-if="row.skew" class="caution"> 时间偏差</span>
            </td>
            <td data-label="统计说明" class="explanation">
              {{ row.note }}
              <span v-if="row.receivedAt && row.receivedAt !== reading.receivedAt">服务端接收 {{ formatRfidTime(row.receivedAt) }}</span>
            </td>
            <td v-if="actions" data-label="操作">
              <button v-if="showAction(index)" type="button" :aria-disabled="!detail" @click="personnel(index)">{{ detail ? '前往人员档案绑定' : '正在核实权限…' }}</button>
              <span v-else>—</span>
            </td>
          </tr>
        </tbody>
      </table>
    </template>
    <div v-if="permission || reading?.rows.length" class="footnote">
      <span v-if="permission">{{ permission }}</span>
      <button v-if="login" type="button" @click="emit('personnel')">前往人员档案登录</button>
      <span v-if="reading?.rows.length">标签登记不能证明画面中人员的身份。</span>
    </div>
  </section>
</template>

<style scoped>
.rfid-results {
  min-width: 0; padding: 16px 18px; background: var(--ui-surface); border: 1px solid var(--ui-line);
  border-radius: var(--ui-radius); color: var(--ui-text); font-size: 14px; line-height: 1.55; overflow-wrap: anywhere;
}
.rfid-results:focus-visible { outline: 2px solid var(--ui-accent); outline-offset: 2px; }
header, .report-meta, .footnote { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 16px; }
h3 { font-size: 17px; margin: 0; }
strong { color: var(--ui-accent); font-weight: 600; }
p, .report-meta, .footnote { margin: 7px 0 0; }
.report-meta, .footnote, .explanation { color: var(--ui-muted); font-size: 13px; }
table { margin: 12px 0; width: 100%; border-collapse: collapse; font-size: 13px; }
td, th { padding: 10px; border-bottom: 1px solid var(--ui-line); text-align: left; }
th { color: var(--ui-muted); background: var(--ui-inset); white-space: nowrap; font-weight: 500; }
td:first-child { max-width: 230px; }
code { color: var(--ui-text); font-size: 14px; font-weight: 600; white-space: normal; }
.registration { white-space: nowrap; }
.known { color: var(--ui-info); }
.caution { color: var(--ui-warning); }
.explanation span { display: block; }
button { cursor: pointer; font: inherit; color: var(--ui-accent); border: 1px solid var(--ui-line); padding: 6px 10px; min-height: 34px; }
button[aria-disabled="true"] { cursor: wait; color: var(--ui-muted); }
@media (max-width: 840px) {
  .rfid-results { padding: 12px; }
  table, tbody, tr { display: block; }
  thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  tr { margin-top: 10px; background: var(--ui-inset); border-radius: var(--ui-radius); padding: 8px 10px; }
  td, td:first-child { display: grid; grid-template-columns: minmax(0, 1fr); max-width: none; padding: 3px 0 3px 7em; border: 0; position: relative; }
  td::before { content: attr(data-label); position: absolute; left: 0; top: 3px; color: var(--ui-muted); }
  .registration { white-space: normal; }
  button { min-height: 42px; }
}
</style>
