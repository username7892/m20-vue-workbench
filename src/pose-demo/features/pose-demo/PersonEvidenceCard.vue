<script setup>
import { computed, ref, useId, watch } from 'vue'

const props = defineProps({
  event: { type: Object, default: null },
})
const emit = defineEmits(['close'])
const headingId = useId()
const tagHeadingId = useId()
const imageFailed = ref(false)
const snapshotUrl = computed(() => props.event?.snapshotUrl || '')
const tags = computed(() => props.event?.rfidTags ?? [])
const personCount = computed(() => {
  const count = props.event?.personCount
  return Number.isInteger(count) && count >= 0 ? count : null
})

watch([() => props.event?.id, snapshotUrl], () => { imageFailed.value = false })
</script>

<template>
  <section class="person-evidence" :aria-labelledby="headingId">
    <header class="evidence-heading">
      <h3 :id="headingId">{{ event?.label || '人员证据' }}</h3>
      <button type="button" class="evidence-close" aria-label="关闭人员证据" @click="emit('close')">
        <span aria-hidden="true">×</span>
      </button>
    </header>

    <figure class="snapshot">
      <img v-if="snapshotUrl && !imageFailed" :key="snapshotUrl" :src="snapshotUrl" alt="模拟现场快照"
        decoding="async" draggable="false" @error="imageFailed = true">
      <p v-else class="snapshot-state" role="status">
        {{ imageFailed ? '快照加载失败' : event ? '等待模拟快照' : '暂无人员快照' }}
      </p>
      <figcaption class="snapshot-caption">
        <span>模拟快照</span>
        <span v-if="snapshotUrl && !imageFailed && personCount !== null">{{ personCount }} 人</span>
      </figcaption>
    </figure>

    <div class="tag-section">
      <div class="tag-heading">
        <h4 :id="tagHeadingId">RFID 模拟标签</h4>
        <span>{{ tags.length }} 条</span>
      </div>
      <ul v-if="tags.length" class="tag-list" role="list" :aria-labelledby="tagHeadingId" tabindex="0">
        <li v-for="(tag, index) in tags" :key="`${tag.epc}-${tag.antenna}-${index}`" class="tag-row">
          <span class="tag-epc" :title="tag.epc"><span class="tag-field">EPC</span> {{ tag.epc }}</span>
          <div class="tag-meta">
            <span>天线 <b>{{ tag.antenna ?? '—' }}</b></span>
            <span>RSSI <b>{{ tag.rssi ?? '—' }}<template v-if="tag.rssi != null"> dBm</template></b></span>
          </div>
        </li>
      </ul>
      <p v-else class="tags-empty">{{ event?.status === 'detected' ? '等待模拟读卡' : '暂无模拟标签' }}</p>
    </div>
  </section>
</template>

<style scoped>
.person-evidence {
  --close-size: 26px;
  --tag-row-height: 45px;
  display: grid;
  gap: 6px;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  padding: 7px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  color: var(--text-primary);
  font-size: var(--text-xs);
}

.evidence-heading, .tag-heading, .tag-meta {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 4px;
}

.evidence-heading { align-items: center; }
.evidence-heading h3 { min-width: 0; font-size: var(--text-sm); line-height: 1.2; overflow-wrap: anywhere; }

.evidence-close {
  display: grid;
  flex: 0 0 var(--close-size);
  place-items: center;
  width: var(--close-size);
  height: var(--close-size);
  border: 1px solid var(--border-color);
  border-radius: 5px;
  background: var(--bg-secondary);
  color: var(--text-primary);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}
.evidence-close:hover { border-color: var(--accent-primary); }
.evidence-close:focus-visible, .tag-list:focus-visible { outline: 2px solid var(--accent-primary); outline-offset: -2px; }

.snapshot {
  position: relative;
  isolation: isolate;
  display: grid;
  place-items: center;
  width: 100%;
  min-width: 0;
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: 5px;
  background: var(--bg-secondary);
}
.snapshot img {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.snapshot-state {
  padding: 5px;
  color: var(--text-secondary);
  text-align: center;
}
.snapshot-caption {
  position: absolute;
  right: 4px;
  bottom: 4px;
  left: 4px;
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 2px;
}
.snapshot-caption span {
  padding: 2px 4px;
  border-radius: 3px;
  background: rgb(7 17 31 / 91%);
  color: #f2f7fc;
  font-size: 11px;
  line-height: 1.25;
}

.tag-section { min-width: 0; }
.tag-heading { padding: 0 1px 3px; color: var(--text-secondary); }
.tag-heading h4 { color: var(--text-primary); font-size: var(--text-xs); }
.tag-list {
  block-size: calc(2 * var(--tag-row-height));
  overflow: hidden auto;
  overscroll-behavior: contain;
  scroll-snap-type: block proximity;
  scrollbar-width: thin;
  touch-action: pan-y;
  border-radius: 5px;
  background: var(--bg-secondary);
  list-style: none;
}
.tag-row {
  display: grid;
  align-content: center;
  box-sizing: border-box;
  block-size: var(--tag-row-height);
  min-width: 0;
  padding: 3px 4px;
  border-bottom: 1px solid var(--border-color);
  scroll-snap-align: start;
  line-height: 12px;
}
.tag-epc {
  display: -webkit-box;
  overflow: hidden;
  word-break: break-all;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  font-family: var(--font-mono);
  font-size: 10px;
}
.tag-field, .tag-meta { color: var(--text-secondary); }
.tag-meta { font-size: 10px; }
.tag-meta b { color: var(--text-primary); font-weight: 550; }
.tags-empty {
  padding: 5px;
  border-radius: 5px;
  background: var(--bg-secondary);
  color: var(--text-secondary);
}

@container (max-height: 400px) {
  .person-evidence {
    --close-size: 24px;
    gap: 3px;
  }
}
</style>
