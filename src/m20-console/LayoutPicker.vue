<script setup lang="ts">
import type { ConsoleLayout } from './layout'
defineProps<{modelValue:ConsoleLayout;notice:string}>()
const emit=defineEmits<{'update:modelValue':[string]}>()
</script>
<template>
  <label class="layout-picker"><span class="sr-only">操作布局</span><select aria-label="操作布局" data-testid="layout-select" :value="modelValue" @change="emit('update:modelValue',($event.target as HTMLSelectElement).value)"><option value="cockpit">驾驶台布局</option><option value="handheld">手持遥控台</option></select><small v-if="notice" role="status">{{ notice }}</small></label>
</template>
