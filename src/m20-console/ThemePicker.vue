<script setup lang="ts">
import { computed, ref } from 'vue'
import { consoleThemes, type ConsoleTheme } from './themes'

const props = defineProps<{ modelValue: ConsoleTheme; notice: string }>()
const emit = defineEmits<{ 'update:modelValue': [ConsoleTheme] }>()
const menu = ref<HTMLDetailsElement>()
const current = computed(() => consoleThemes.find(theme => theme.id === props.modelValue) || consoleThemes[0])
function close() {
  if (!menu.value) return
  menu.value.open = false
  menu.value.querySelector('summary')?.focus()
}
function choose(value: ConsoleTheme) {
  emit('update:modelValue', value)
  close()
}
</script>

<template>
  <details ref="menu" class="theme-picker" data-testid="theme-picker" @keydown.esc.prevent.stop="close">
    <summary aria-label="选择界面风格"><span class="theme-indicator" aria-hidden="true"></span><span class="theme-prefix">风格 · </span>{{ current.name }}</summary>
    <section class="theme-menu" aria-label="界面风格">
      <header><strong>界面风格</strong><span>四种场景，一套操作</span></header>
      <button v-for="theme in consoleThemes" :key="theme.id" type="button" :data-testid="`theme-${theme.id}`" :aria-pressed="modelValue === theme.id" @click="choose(theme.id)">
        <span class="theme-swatch" :class="`swatch-${theme.id}`" aria-hidden="true"><i></i><i></i><i></i></span>
        <span><strong>{{ theme.name }}</strong><small>{{ theme.description }}</small></span>
        <span class="theme-chosen" aria-hidden="true">{{ modelValue === theme.id ? '✓' : '' }}</span>
      </button>
      <p v-if="notice" role="status">{{ notice }}</p>
      <footer>仅改变此浏览器外观 · 不改变视频和设备参数</footer>
    </section>
  </details>
</template>
