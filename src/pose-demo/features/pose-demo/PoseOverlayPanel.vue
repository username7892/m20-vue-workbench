<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import UiIcon from '../../components/UiIcon.vue'

const props = defineProps({
  kind: { type: String, required: true },
  icon: { type: String, required: true },
  label: { type: String, required: true },
  openLabel: { type: String, required: true },
  panelId: { type: String, required: true },
  stageWidth: { type: Number, required: true },
  stageHeight: { type: Number, required: true },
  bottomInset: { type: Number, default: 0 },
  dockAtBottom: Boolean,
  draggable: { type: Boolean, default: true },
})
const open = defineModel('open', { type: Boolean, required: true })
const dock = ref(null)
const panel = ref(null)
const position = shallowRef(null)
const dragging = ref(false)
const panelSize = shallowRef({ width: 0, height: 0 })
let press = null
let suppressClick = false
let observer

const actionLabel = computed(() => {
  if (position.value) return `将${props.label}放回${props.dockAtBottom ? '左下角' : '左上角'}`
  return open.value ? `收起${props.label}` : props.openLabel
})

const limits = computed(() => {
  const { width, height } = panelSize.value
  // The scene docks start 12 px from its edges.
  const bottomMargin = Math.max(12, props.bottomInset + 8)
  return {
    x: Math.max(0, props.stageWidth - width - 24),
    y: Math.max(0, props.stageHeight - height - 12 - bottomMargin),
  }
})

function constrainPosition({ x, y }) {
  return {
    x: Math.max(0, Math.min(x, limits.value.x)),
    y: Math.max(0, Math.min(y, limits.value.y)),
  }
}

const bottomDocked = computed(() => props.dockAtBottom && open.value && !position.value)
const placement = computed(() => {
  if (bottomDocked.value) return { transform: `translateY(${limits.value.y}px)` }
  if (!position.value) return undefined
  const { x, y } = constrainPosition(position.value)
  return { transform: `translate(${x}px, ${y}px)` }
})

const dockStyle = computed(() => {
  if (props.dockAtBottom) return { width: '34px', height: '34px' }
  if (!position.value) return undefined
  const { width, height } = panelSize.value
  return { width: `${width}px`, height: `${height}px` }
})

function panelPosition() {
  const rect = panel.value.getBoundingClientRect()
  const stack = dock.value.parentElement.getBoundingClientRect()
  return { x: rect.left - stack.left, y: rect.top - stack.top }
}

function measurePanel() {
  const { width, height } = panel.value.getBoundingClientRect()
  panelSize.value = { width, height }
}

function startDrag(event) {
  suppressClick = false
  if (!props.draggable || !open.value || !event.isPrimary || event.button !== 0) return
  measurePanel()
  const origin = panelPosition()
  press = { id: event.pointerId, x: event.clientX, y: event.clientY, origin }
  event.currentTarget.setPointerCapture(event.pointerId)
}

function moveDrag(event) {
  if (press?.id !== event.pointerId) return
  const dx = event.clientX - press.x
  const dy = event.clientY - press.y
  if (!dragging.value && Math.hypot(dx, dy) < 5) return
  dragging.value = true
  position.value = constrainPosition({ x: press.origin.x + dx, y: press.origin.y + dy })
}

function endDrag(event) {
  if (press?.id !== event.pointerId) return
  suppressClick = dragging.value
  dragging.value = false
  press = null
}

function clickLogo(event) {
  if (suppressClick && event.detail !== 0) {
    suppressClick = false
    return
  }
  suppressClick = false
  if (position.value) position.value = null
  else open.value = !open.value
}

onMounted(() => {
  measurePanel()
  observer = new ResizeObserver(measurePanel)
  observer.observe(panel.value)
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div ref="dock" :style="dockStyle">
    <div
      ref="panel"
      class="pose-overlay-panel"
      :class="[`pose-${kind}`, { 'is-floating': position, 'is-draggable': draggable, 'is-dragging': dragging, 'is-bottom-docked': bottomDocked }]"
      :data-scene-obstacle="kind"
      :style="placement"
    >
      <button
        type="button"
        class="pose-overlay-toggle"
        :class="`${kind}-toggle`"
        :aria-expanded="open"
        :aria-label="actionLabel"
        :title="draggable && open ? `按住拖动 · 点击${actionLabel}` : actionLabel"
        :aria-controls="panelId"
        @pointerdown="startDrag"
        @pointermove="moveDrag"
        @pointerup="endDrag"
        @pointercancel="endDrag"
        @lostpointercapture="endDrag"
        @click="clickLogo"
      >
        <UiIcon :name="icon" :size="17" />
      </button>
      <slot />
    </div>
  </div>
</template>

<style scoped>
.pose-overlay-panel {
  position: relative;
  min-width: 34px;
  min-height: 34px;
}

.pose-overlay-panel.is-bottom-docked { width: max-content; }

.pose-overlay-panel.is-floating {
  position: absolute;
  inset: 0 auto auto 0;
  width: max-content;
  z-index: 1;
}
.pose-overlay-panel.is-floating:focus-within,
.pose-overlay-panel.is-dragging { z-index: 2; }

.pose-overlay-toggle {
  position: absolute;
  z-index: 2;
  inset: 0 auto auto 0;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  color: var(--text-secondary);
  cursor: pointer;
  touch-action: none;
  user-select: none;
}

.pose-overlay-toggle:hover,
.pose-overlay-toggle[aria-expanded='true'] { border-color: var(--accent-primary); color: var(--accent-primary); }
.is-draggable .pose-overlay-toggle[aria-expanded='true'] { cursor: grab; }
.is-dragging .pose-overlay-toggle { cursor: grabbing; }
</style>
