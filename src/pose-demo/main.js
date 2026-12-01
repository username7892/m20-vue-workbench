import { createApp } from 'vue'
import PoseDemoWorkspace from './features/pose-demo/PoseDemoWorkspace.vue'
import { initializeAppearance } from './composables/useAppearance.js'
import './assets/main.css'
import './assets/appearance.css'

initializeAppearance(new URLSearchParams(window.location.search).get('theme'))
createApp(PoseDemoWorkspace).mount('#app')
