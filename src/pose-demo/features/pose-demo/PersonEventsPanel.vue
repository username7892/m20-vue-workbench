<script setup>
import { computed, useId } from 'vue'

const props = defineProps({
  events: {
    type: Array,
    default: () => [],
    validator: events => events.every(event =>
      event &&
      (typeof event.id === 'string' && Boolean(event.id.trim()) || Number.isFinite(event.id)) &&
      typeof event.label === 'string' && Boolean(event.label.trim()) &&
      [event.x, event.y, event.z, event.seenAt].every(Number.isFinite) && event.seenAt >= 0 &&
      (event.status === 'detected' && event.cameraAt === null ||
        event.status === 'recorded' && Number.isFinite(event.cameraAt) && event.cameraAt >= 0)),
  },
})

const titleId = useId()
const orderedEvents = computed(() => [...(props.events ?? [])].sort((a, b) => b.seenAt - a.seenAt))
const axes = ['x', 'y', 'z']
const seconds = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const coordinate = new Intl.NumberFormat('zh-CN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: false,
})
</script>

<template>
  <section class="person-events" :aria-labelledby="titleId">
    <header class="events-heading">
      <h2 :id="titleId">人员事件</h2>
      <span class="simulation-label">模拟数据</span>
    </header>

    <p v-if="!orderedEvents.length" class="events-empty">播放路线后查看模拟人员事件。</p>
    <ol v-else class="events-list" role="list" aria-label="模拟人员事件，最新事件在前" tabindex="0">
      <li v-for="event in orderedEvents" :key="event.id" class="event">
        <h3>{{ event.label }}</h3>
        <dl class="event-data">
          <div class="event-line">
            <dt>雷达检测</dt>
            <dd><time :datetime="`PT${event.seenAt.toFixed(2)}S`" title="路线开始后的时间">{{ seconds.format(event.seenAt) }} s</time></dd>
          </div>
          <div class="event-position">
            <dt>雷达地图坐标（m）</dt>
            <dd class="coordinates">
              <span v-for="axis in axes" :key="axis"><b>{{ axis.toUpperCase() }}</b> {{ coordinate.format(event[axis]) }}</span>
            </dd>
          </div>
          <div class="event-line event-camera">
            <dt>相机采样</dt>
            <dd v-if="event.status === 'recorded'">
              <time :datetime="`PT${event.cameraAt.toFixed(2)}S`" title="路线开始后的时间">{{ seconds.format(event.cameraAt) }} s</time>
            </dd>
            <dd v-else class="camera-pending">等待模拟画面</dd>
          </div>
        </dl>
        <p v-if="event.status === 'recorded'" class="camera-note">事件附近画面 · 未关联</p>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.person-events {
  display: flex;
  flex-direction: column;
  gap: 9px;
  min-width: 0;
  min-height: 0;
  padding: 11px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  color: var(--text-primary);
}

.events-heading {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 8px;
}

.events-heading h2 { font-size: var(--text-base); font-weight: 650; }
.simulation-label { color: var(--accent-primary); font-size: var(--text-xs); }
.events-empty { color: var(--text-secondary); font-size: var(--text-xs); line-height: 1.5; }

.events-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
  align-content: start;
  gap: 7px;
  min-height: 0;
  max-height: min(16rem, 45vh);
  overflow-y: auto;
  border-radius: var(--radius-sm);
  list-style: none;
}
.events-list:focus-visible { outline: 2px solid var(--accent-primary); outline-offset: 2px; }

.event {
  display: grid;
  gap: 5px;
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--bg-secondary);
  font-size: var(--text-xs);
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.event h3 { font-size: var(--text-sm); font-weight: 650; }

.event-data { display: grid; gap: 5px; }
.event-data dt { color: var(--text-secondary); }
.event-line {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 2px 8px;
}
.event-line time, .coordinates { font-family: var(--font-mono); }
.coordinates {
  display: flex;
  flex-wrap: wrap;
  gap: 1px 9px;
  margin-top: 2px;
}
.coordinates b { color: var(--text-secondary); font-weight: 500; }
.event-camera { padding-top: 5px; border-top: 1px solid var(--border-color); }
.camera-pending, .camera-note { color: var(--warning); }
.camera-note { margin-top: -2px; }
</style>
