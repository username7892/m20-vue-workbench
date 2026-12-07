import { ref, type InjectionKey, type Ref } from 'vue'
export type ConsoleLayout='cockpit'|'handheld'
export const layoutKey:InjectionKey<Ref<ConsoleLayout>>=Symbol('console-layout')
const key='m20.console.layout.v1'
export function createLayoutPreference() {
  const layout=ref<ConsoleLayout>('cockpit'),notice=ref('')
  try {const saved=localStorage.getItem(key);if(saved==='handheld'||saved==='cockpit')layout.value=saved}catch{notice.value='布局仅本次页面生效'}
  function select(value:string) {
    if(value!=='cockpit'&&value!=='handheld')return
    layout.value=value
    try{localStorage.setItem(key,value);notice.value=''}catch{notice.value='布局已切换，仅本次页面生效'}
  }
  return {layout,notice,select}
}
