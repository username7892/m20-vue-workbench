<script setup>
defineProps({
  items: { type: Array, required: true },
  layers: { type: Object, required: true },
  lockedLayer: String,
})

defineEmits(['change'])
</script>

<template>
  <div class="layer-options" role="group" aria-label="地图图层">
    <label v-for="[id, label] in items" :key="id" class="layer-choice">
      <input type="checkbox" :checked="layers[id]" :disabled="lockedLayer === id" @change="$emit('change', id, $event.target.checked)">{{ label }}
    </label>
  </div>
</template>
