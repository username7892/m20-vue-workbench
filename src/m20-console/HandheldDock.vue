<script setup lang="ts">
import { inject } from 'vue'
import { consoleKey } from './store'
defineProps<{mainView:'video'|'map';videoAvailable:boolean}>()
const emit=defineEmits<{workspace:['video'|'map'];tool:['tasks'|'rfid'|'detections'|'sensors'];charge:[]}>()
const store=inject(consoleKey)!
async function action(value:'STAND_UP'|'LIE_DOWN') {
  if(store.directBlock())return
  const label=value==='STAND_UP'?'起立':'趴下'
  if(window.confirm(`确认执行${label}？\n机器人可能运动，请确认现场通道清空、操作员在场且急停可用。`))await store.directAction(value,true)
}
</script>
<template>
  <nav class="handheld-dock" aria-label="手持遥控快捷操作">
    <div class="dock-group dock-workspaces"><button v-if="videoAvailable" data-testid="dock-video" :aria-pressed="mainView==='video'" @click="emit('workspace','video')"><span>◎</span>视频</button><button data-testid="dock-map" :aria-pressed="mainView==='map'" @click="emit('workspace','map')"><span>▧</span>地图 / 定位</button></div>
    <div class="dock-group"><button data-testid="stand-up" :disabled="!!store.directBlock()" :title="store.directBlock()||'确认后下发起立'" @click="action('STAND_UP')"><span>↑</span>起立</button><button data-testid="lie-down" :disabled="!!store.directBlock()" :title="store.directBlock()||'确认后下发趴下'" @click="action('LIE_DOWN')"><span>↓</span>趴下</button></div>
    <div class="dock-group"><button @click="emit('tool','tasks')"><span>⌖</span>巡检任务</button><button @click="emit('charge')"><span>↩</span>回桩充电</button><button @click="emit('tool','rfid')"><span>▤</span>RFID</button><button @click="emit('tool','detections')"><span>◈</span>检测</button></div>
    <p class="dock-state" :class="{warning:!!store.directBlock()}">{{ store.directBlock()||'基础动作需确认 · 任务从面板启动' }}</p>
  </nav>
</template>
