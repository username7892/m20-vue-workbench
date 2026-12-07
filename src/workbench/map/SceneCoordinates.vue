<script setup>
defineProps({ pose: Object, cursor: Object })

function coordinate(value) {
  return Number.isFinite(value) ? `${value.toFixed(2)} m` : '—'
}

function heading(yaw) {
  return Number.isFinite(yaw) ? `${(yaw * 180 / Math.PI).toFixed(2)}°` : '—'
}
</script>

<template>
  <dl class="scene-coordinates" aria-label="地图坐标">
    <div>
      <dt>机器狗</dt>
      <dd><span>X {{ coordinate(pose?.x) }}</span><span>Y {{ coordinate(pose?.y) }}</span><span>朝向 {{ heading(pose?.yaw) }}</span></dd>
    </div>
    <div>
      <dt>鼠标</dt>
      <dd><span>X {{ coordinate(cursor?.x) }}</span><span>Y {{ coordinate(cursor?.y) }}</span></dd>
    </div>
  </dl>
</template>

<style scoped>
.scene-coordinates {
  display: grid;
  gap: 3px;
  max-width: 100%;
  margin: 0 0 0 auto;
  padding: 5px 8px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--overlay);
  color: var(--text);
  font: .72rem/1.35 var(--mono);
  pointer-events: none;
}
.scene-coordinates > div { display: grid; grid-template-columns: 3em minmax(0, 1fr); gap: 6px; }
.scene-coordinates dt { color: var(--muted); }
.scene-coordinates dd { display: flex; flex-wrap: wrap; gap: 2px 8px; margin: 0; }
.scene-coordinates span { white-space: nowrap; }
</style>
