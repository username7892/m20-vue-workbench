import { ref, watch } from 'vue'
import type { WorkbenchMapCatalog } from '../workbench/useWorkbenchMapCatalog'
import type { Resource } from './polling'
import type { MapOption } from './types'

export type MapReading = { id: string; reason: string }
export type GridState = {
  selectedId: string
  displayedId: string
  phase: 'loading' | 'ready' | 'error' | 'unknown'
  message: string
  signature: string
}

// The regular poll may be waiting on an unrelated endpoint when a reading expires.
export function useReadingTime(enabled: () => boolean) {
  const now = ref(Date.now())
  watch(enabled, (active, _, onCleanup) => {
    if (!active) return
    now.value = Date.now()
    const timer = window.setInterval(() => { now.value = Date.now() }, 1000)
    onCleanup(() => window.clearInterval(timer))
  }, { immediate: true })
  return now
}

export function mapListIssue(maps: Resource<MapOption[]>, now = Date.now()): string {
  if (maps.error) return '地图列表读取失败 · ' + maps.error
  if (maps.loading && !maps.updatedAt) return '正在读取地图'
  if (maps.stale || !maps.updatedAt || now - maps.updatedAt >= 15000) return '地图列表已过期，请刷新核对'
  if (!Array.isArray(maps.data) || maps.data.some(m => !m || typeof m.id !== 'string' || !m.id.trim())
    || new Set(maps.data.map(m => m.id)).size !== maps.data.length) return '地图列表数据异常，请刷新核对'
  return ''
}

export function selectedReading(maps: Resource<MapOption[]>, now = Date.now()): MapReading {
  const issue = mapListIssue(maps, now)
  if (issue) return { id: '', reason: issue }
  const selected = maps.data!.filter(map => map.selected === true)
  if (selected.length !== 1) return { id: '', reason: selected.length ? '存在多个选中项，栅格预览待核对' : '没有选中项，栅格预览待核对' }
  return { id: selected[0]!.id, reason: '' }
}

export function activeReading(
  maps: Resource<MapOption[]>, catalog: WorkbenchMapCatalog | null | undefined,
  catalogError: string | undefined, catalogReadAt: number, now = Date.now(),
): MapReading {
  const issue = mapListIssue(maps, now)
  if (issue) return { id: '', reason: issue }
  if (catalogError) return { id: '', reason: '地图目录读取失败 · ' + catalogError }
  if (!catalog || !catalogReadAt) return { id: '', reason: '正在读取地图目录' }
  if (now - catalogReadAt >= 15000) return { id: '', reason: '地图目录已过期，请刷新核对' }
  const active = maps.data!.filter(map => map.active === true)
  if (active.length !== 1) return { id: '', reason: active.length ? '地图服务报告多个活动项，活动地图待核对' : '地图服务未报告活动地图' }
  if (!catalog.activeId || !catalog.maps.includes(catalog.activeId)) return { id: '', reason: '地图目录未确认活动地图' }
  const id = active[0]!.id
  if (id !== catalog.activeId) return { id: '', reason: `活动地图待核对，地图服务显示 ${id}，地图目录显示 ${catalog.activeId}` }
  return { id, reason: '' }
}
