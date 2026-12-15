import { ref, shallowRef, watch, type Ref } from 'vue'
import { request } from '../m20-console/api'
import { createPoller } from '../m20-console/polling'

export interface WorkbenchMapCatalog {
  activeId: string | null
  maps: string[]
  revisions?: Record<string, string | null>
}

export function useWorkbenchMapCatalog(enabled: Ref<boolean>) {
  const catalog = shallowRef<WorkbenchMapCatalog | null>(null)
  const catalogError = ref('')
  const catalogReadAt = ref(0)
  let reader: { controller: AbortController; pending?: Promise<void> } | null = null

  function refresh(force = false): Promise<void> {
    const current = reader
    if (!current) return Promise.resolve()
    if (current.pending) {
      if (!force) return current.pending
      return current.pending.then(() => reader === current ? refresh() : undefined)
    }
    current.pending = request<WorkbenchMapCatalog>('/api/workbench/maps', {signal: current.controller.signal}, 17000)
      .then(data => {
        if (current.controller.signal.aborted) return
        if (!data || !Array.isArray(data.maps) || !data.maps.every(map => typeof map === 'string')
          || (data.activeId !== null && !data.maps.includes(data.activeId))) throw new Error('地图目录响应无效')
        catalog.value = data
        catalogError.value = ''
        catalogReadAt.value = Date.now()
      }).catch(error => {
        if (!current.controller.signal.aborted) catalogError.value = error.message
      }).finally(() => { current.pending = undefined })
    return current.pending
  }

  watch(enabled, (active, _, onCleanup) => {
    if (!active) return
    const controller = new AbortController()
    reader = { controller }
    const poller = createPoller(refresh, 5000)
    poller.start()
    onCleanup(() => {
      poller.stop()
      controller.abort()
      reader = null
      catalog.value = null
      catalogError.value = ''
      catalogReadAt.value = 0
    })
  }, { immediate: true })

  return { catalog, catalogError, catalogReadAt, refresh }
}
