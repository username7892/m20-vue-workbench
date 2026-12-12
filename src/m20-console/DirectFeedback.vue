<script setup lang="ts">
import { inject } from 'vue'
import { consoleKey } from './store'
const store=inject(consoleKey)!
function release() {
  if(!store.canReleaseDirect())return
  if(window.confirm('确认已在现场核对机器人、导航和定位状态，当前无活动任务？\n这只解除本地等待，不证明上次请求成功，也不会自动重发命令。'))store.releaseDirect(true)
}
</script>
<template>
  <div v-if="store.directOperation.pending||store.directOperation.error||store.directOperation.message" class="direct-feedback" :class="{ 'direct-error':store.directOperation.error }" role="status">
    <span>{{ store.directOperation.pending?'正在等待控制结果，请勿重复下发…':store.directOperation.error||store.directOperation.message }}<small v-if="store.directOperation.requestId">请求编号 {{ store.directOperation.requestId }}</small><small v-if="store.directOperation.uncertain">直接控制与新任务已锁定</small></span>
    <button v-if="store.canReleaseDirect()" @click="release">已现场核对，解除等待</button>
    <button v-else-if="store.directOperation.uncertain" @click="store.refresh()" :disabled="store.refreshing">刷新状态（不重发）</button>
    <button v-else-if="!store.directOperation.pending" aria-label="收起控制反馈" @click="store.directOperation.error='';store.directOperation.message=''">✕</button>
  </div>
</template>

<style scoped>
.direct-feedback{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:10px 12px;border:1px solid #43818a;border-radius:6px;font-size:13px;line-height:1.6;overflow-wrap:anywhere}
.direct-feedback span{flex:1 1 190px}.direct-feedback small{display:block;font-size:11px}
.direct-feedback.direct-error{border-color:#ce6858}
.direct-feedback button{border:1px solid currentColor;color:inherit;background:transparent;padding:5px 8px;border-radius:4px}
</style>
