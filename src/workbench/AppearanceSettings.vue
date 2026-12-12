<script setup>
import { computed, useId } from 'vue'
import { consoleThemes } from '../m20-console/themes'
import { pointCloudColorStops } from './map/mapAppearance.js'

const props = defineProps({
  businessTheme: String,
  themeNotice: String,
  appearanceNotice: String,
  cloudNotice: String,
  modelValue: {
    type: String,
    default: 'system',
    validator: (value) => ['dark', 'light', 'system'].includes(value),
  },
  cloudStyle: {
    type: String,
    default: 'current',
    validator: (value) => ['current', 'pose-demo'].includes(value),
  },
  appearance: { type: String, default: 'dark' },
})
const emit = defineEmits(['update:modelValue', 'update:cloudStyle', 'update:businessTheme'])
const groupId = useId()
const cloudChoices = [
  { value: 'current', dark: '钢蓝 · 雾蓝 · 冰白', light: '灰蓝 · 钢蓝 · 深蓝' },
  { value: 'pose-demo', dark: '蓝色 · 青绿 · 暖黄', light: '靛蓝 · 深青 · 赭棕' },
]
const settings = computed(() => [
  {
    id: 'theme', property: 'modelValue', title: '界面外观', description: '调整工作台的深浅色，可跟随系统。', notice: props.appearanceNotice,
    choices: [
      { value: 'dark', label: '深色' },
      { value: 'light', label: '浅色' },
      { value: 'system', label: '跟随系统' },
    ],
  },
  {
    id: 'business', property: 'businessTheme', title: '业务页面配色',
    description: '应用于巡检总览、任务执行和设备管理等页面。', notice: props.themeNotice,
    choices: consoleThemes.map(theme => ({ value: theme.id, label: theme.name })),
  },
  {
    id: 'cloud', property: 'cloudStyle', title: '点云风格', description: '调整三维点云配色，颜色随界面深浅变化。', notice: props.cloudNotice,
    choices: cloudChoices.map(choice => ({
      value: choice.value,
      label: choice[props.appearance],
      swatch: { '--cloud-swatch': pointCloudColorStops(props.appearance, choice.value).join(', ') },
    })),
  },
])
</script>

<template>
  <section class="appearance-settings" :aria-labelledby="`${groupId}-theme-heading`">
    <p class="preference-help">外观选项即时生效，偏好保存在当前浏览器。更改外观不会应用检测设置。</p>
    <div v-for="setting in settings" :key="setting.id" class="appearance-panel">
      <header class="appearance-heading">
        <component :is="setting.id === 'theme' ? 'h1' : 'h2'" :id="`${groupId}-${setting.id}-heading`">{{ setting.title }}</component>
        <p :id="`${groupId}-${setting.id}-hint`">{{ setting.description }}</p>
        <p v-if="setting.notice" role="status">{{ setting.notice }}</p>
      </header>
      <fieldset class="appearance-options" :aria-labelledby="`${groupId}-${setting.id}-heading`" :aria-describedby="`${groupId}-${setting.id}-hint`">
        <label v-for="choice in setting.choices" :key="choice.value" class="appearance-choice">
          <span class="theme-swatch" :data-theme-swatch="choice.value" :style="choice.swatch" aria-hidden="true"></span>
          <span>{{ choice.label }}</span>
          <input
            type="radio" :name="`${groupId}-${setting.id}`" :value="choice.value" :checked="props[setting.property] === choice.value"
            @change="emit(`update:${setting.property}`, choice.value)"
          >
        </label>
      </fieldset>
    </div>
  </section>
</template>

<style scoped>
.appearance-settings { display: grid; gap: 10px; min-width: 0; padding: clamp(11px, 2vw, 24px); color: var(--text); }
.appearance-panel {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 13px 20px;
  min-width: 0;
  padding: 15px 17px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--panel);
}
.appearance-heading { flex: 1 1 150px; min-width: 0; }
.appearance-heading :is(h1, h2) { margin: 0; font-size: 17px; font-weight: 650; line-height: 1.35; }
.appearance-heading p { margin: 4px 0 0; color: var(--muted); font-size: 13px; line-height: 1.45; }
.preference-help { margin: 0 0 4px; color: var(--muted); font-size: 13px; line-height: 1.6; }
.appearance-heading p[role=status] { color: var(--accent); font-weight: 600; }
.appearance-options { display: flex; flex-wrap: wrap; gap: 7px; min-inline-size: 0; margin: 0; padding: 0; border: 0; }
.appearance-choice {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 36px;
  padding: 5px 9px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--field, var(--panel));
  color: var(--muted);
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
}
.appearance-choice:hover { border-color: var(--accent-line, var(--accent)); color: var(--text); }
.appearance-choice:has(input:checked) { border-color: var(--accent); background: var(--accent-fill, var(--panel)); color: var(--text); }
.appearance-choice:has(input:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
.appearance-choice input { width: 15px; height: 15px; margin: 0; accent-color: var(--accent); cursor: inherit; }
.appearance-choice input:focus-visible { outline: none; }
.theme-swatch {
  display: inline-grid;
  flex: 0 0 22px;
  align-items: end;
  width: 22px;
  height: 15px;
  padding: 2px 3px;
  overflow: hidden;
  border: 1px solid #71869d;
  border-radius: 3px;
  background: #101c2d;
}
.theme-swatch::after { content: ''; height: 2px; border-radius: 1px; background: #50cfeb; }
.theme-swatch[data-theme-swatch=daylight], .theme-swatch[data-theme-swatch=light] { border-color: #899eb0; background: #fff; }
.theme-swatch[data-theme-swatch=light]::after { background: #1e657e; }
.theme-swatch[data-theme-swatch=system] { background: linear-gradient(110deg, #101c2d 48%, #eef3f8 49%); }
.theme-swatch[data-theme-swatch=system]::after { background: linear-gradient(90deg, #50cfeb 50%, #1e657e 50%); }
.theme-swatch:is([data-theme-swatch=current], [data-theme-swatch=pose-demo]) { align-items: center; }
.theme-swatch:is([data-theme-swatch=current], [data-theme-swatch=pose-demo])::after {
  height: 4px;
  background: linear-gradient(90deg, var(--cloud-swatch));
}
:root[data-theme='light'] .theme-swatch:is([data-theme-swatch=current], [data-theme-swatch=pose-demo]) { border-color: #899eb0; background: #fff; }
.theme-swatch[data-theme-swatch=amber] { background:#2c1d0c }
.theme-swatch[data-theme-swatch=amber]::after { background:#ffbb5e }
.theme-swatch[data-theme-swatch=graphite] { background:#35383c }
.theme-swatch[data-theme-swatch=graphite]::after { background:#d4dadf }
@media (max-width: 390px) {
  .appearance-panel { padding: 12px; }
  .appearance-choice { padding-inline: 7px; }
}
</style>
