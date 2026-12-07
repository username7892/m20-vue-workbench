import { ref } from 'vue'

export const consoleThemes = [
  { id:'ocean', name:'深海青', description:'日常巡检 · 青色重点 / 深蓝分区' },
  { id:'daylight', name:'日光浅色', description:'明亮环境 · 清晰深字 / 高对比边界' },
  { id:'graphite', name:'工业石墨', description:'控制室 · 硬朗分区 / 数值突出' },
  { id:'amber', name:'夜巡琥珀', description:'夜间巡检 · 低亮界面 / 暖色文字' },
] as const
export type ConsoleTheme = typeof consoleThemes[number]['id']
export const themeStorageKey = 'm20.console.theme.v1'
type ThemeStorage = Pick<Storage, 'getItem' | 'setItem'>
const isTheme = (value: unknown): value is ConsoleTheme => consoleThemes.some(theme => theme.id === value)

export function createThemePreference(storage?: ThemeStorage) {
  const theme = ref<ConsoleTheme>('ocean')
  const notice = ref('')
  let target: ThemeStorage | undefined
  try {
    target = storage ?? window.localStorage
    const saved = target.getItem(themeStorageKey)
    if (isTheme(saved)) theme.value = saved
  } catch { notice.value = '浏览器存储不可用，风格仅本次页面生效' }

  function select(value: string) {
    if (!isTheme(value)) return
    theme.value = value
    try {
      if (!target) throw new Error('Storage unavailable')
      target.setItem(themeStorageKey, value)
      notice.value = ''
    } catch { notice.value = '风格已切换，仅本次页面生效，刷新后可能恢复默认' }
  }
  return {theme,notice,select}
}
