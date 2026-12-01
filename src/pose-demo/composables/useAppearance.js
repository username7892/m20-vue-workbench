import { computed, ref, watch } from 'vue'

const storageKey = 'quadpatrol-appearance'
const choices = ['dark', 'light', 'system']

function readPreference() {
  try {
    const saved = window.localStorage.getItem(storageKey)
    if (choices.includes(saved)) return saved
  } catch {
    // The current session still works if browser storage is unavailable.
  }
  return 'dark'
}

const mediaQuery = window.matchMedia?.('(prefers-color-scheme: dark)')
const storedPreference = ref(readPreference())
const themeOverride = ref(null)
const systemTheme = ref(mediaQuery?.matches === false ? 'light' : 'dark')
const preference = computed(() => themeOverride.value ?? storedPreference.value)
const resolvedTheme = computed(() => preference.value === 'system' ? systemTheme.value : preference.value)

function setPreference(next) {
  if (!choices.includes(next)) return
  storedPreference.value = next
  try {
    window.localStorage.setItem(storageKey, next)
  } catch {
    // Theme changes still apply in this tab.
  }
}

export function initializeAppearance(theme) {
  themeOverride.value = choices.includes(theme) ? theme : null
  watch(resolvedTheme, (theme) => {
    const root = document.documentElement
    root.dataset.theme = theme
    const browserColor = getComputedStyle(root).getPropertyValue('--bg-primary').trim()
    if (browserColor) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', browserColor)
  }, { immediate: true, flush: 'sync' })

  mediaQuery?.addEventListener('change', (event) => {
    systemTheme.value = event.matches ? 'dark' : 'light'
  })
  window.addEventListener('storage', (event) => {
    if (event.storageArea === window.localStorage && (event.key === storageKey || event.key === null)) {
      storedPreference.value = readPreference()
    }
  })
}

export function useAppearance() {
  return { preference, resolvedTheme, setPreference }
}
