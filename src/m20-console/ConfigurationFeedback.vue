<script setup lang="ts">
import { inject, ref, watch } from 'vue'
import { consoleKey } from './store'
import { request } from './api'
import { getDockCalibration } from './dockCalibration'
import type { Route, PatrolSchedule, MapOption, RouteMapBinding } from './types'
const store = inject(consoleKey)!
const operation = store.configuration
const reading = ref(false)
const data = ref<unknown>(null)
const error = ref('')
const checkedId = ref('')
const routeSummary = ref('')
watch(() => [operation.requestId, operation.uncertain], () => { data.value = null; error.value = '' })
async function read() {
  if (operation.pending || reading.value) return
  const { scope, target, requestId } = operation
  reading.value = true
  error.value = ''
  data.value = null
  routeSummary.value = ''
  try {
    let result: unknown
    if (scope === 'routes') {
      const [routes, bindings] = await Promise.all([
        request<Route[]>('/api/routes'), request<RouteMapBinding[]>('/api/workbench/route-maps'),
      ])
      if (!Array.isArray(routes) || !Array.isArray(bindings)) throw new Error('路线或地图绑定读回无效')
      if (requestId !== operation.requestId) return
      store.routes.invalidate()
      store.routes.accept(routes)
      store.routeMaps.invalidate()
      store.routeMaps.accept(bindings)
      if (target.routeId) {
        const route = routes.find(r => r.id === target.routeId)
        const binding = bindings.find(b => b.routeId === target.routeId)
        const saved = route ? '服务器路线「' + route.name + '」v' + route.version : '服务器未找到该路线'
        const bound = binding ? '绑定 ' + binding.mapKey + ' v' + binding.routeVersion + ' · 修订 ' + (binding.mapRevision || '缺失') : '未绑定地图'
        routeSummary.value = saved + ' · ' + bound
      }
      result = target.routeId ? { route: routes.find(r => r.id === target.routeId) ?? null, bindings: bindings.filter(b => b.routeId === target.routeId) } : { routes, bindings }
    } else if (scope === 'schedule') {
      const value = await request<PatrolSchedule>('/api/patrol/schedule')
      if (!value || typeof value.enabled !== 'boolean' || !value.state) throw new Error('计划读回无效')
      if (requestId !== operation.requestId) return
      store.schedule.invalidate()
      store.schedule.accept(value)
      result = value
    } else if (scope === 'map-preview') {
      const value = await request<MapOption[]>('/api/map/available')
      if (!Array.isArray(value) || !value.some(map => map.selected)) throw new Error('地图读回无效')
      if (requestId !== operation.requestId) return
      store.maps.invalidate()
      store.maps.accept(value)
      result = value
    } else if (scope === 'dock-coordinates') {
      if (!Number.isSafeInteger(target.mapId) || !target.mapKey || !Number.isSafeInteger(target.revision)) {
        throw new Error('旧记录缺少原地图、编号或桩位版本，保留等待，请人工核对')
      }
      const value = await request<{coordinates:{revision:number; requiresConfirmation:boolean; mapKey:string}}>('/api/dock-coordinates?mapId=' + target.mapId)
      const c = value?.coordinates
      if (!c || !Number.isSafeInteger(c.revision) || c.mapKey !== target.mapKey || typeof c.requiresConfirmation !== 'boolean') throw new Error('充电坐标或地图读回无效')
      result = value
    } else if (scope.startsWith('dock:')) {
      const id = scope.slice(5)
      if (!/^\d+$/.test(id) || Number(id) !== target.mapId || !Number.isSafeInteger(target.revision)) throw new Error('原桩位编号或版本不明确，保留等待，请人工核对')
      result = await getDockCalibration(Number(id)) ?? { message: '服务器当前未标定该地图桩位' }
    } else throw new Error('未知来源的旧记录，保留等待，请人工核对')
    if (requestId !== operation.requestId || !operation.uncertain) return
    data.value = result
    checkedId.value = requestId
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally { reading.value = false }
}
function release() {
  if (data.value && checkedId.value === operation.requestId && window.confirm('确认已核对下方服务器只读结果？\n解除等待不表示原请求成功，不会重发请求。路线草稿仍需重新加载核对。')) {
    store.confirmConfigurationRead(true, operation.scope, checkedId.value)
  }
}
</script>
<template>
  <section v-if="operation.uncertain" class="configuration-feedback" role="alert">
    <strong>配置结果未确认 · {{ operation.scope }}</strong>
    <span>{{ operation.error }}</span>
    <span v-if="operation.target.mapKey">原地图 {{ operation.target.mapKey }}</span>
    <span v-if="operation.target.mapId != null">编号 {{ operation.target.mapId }}</span>
    <span v-if="operation.target.revision != null">原版本 {{ operation.target.revision }}</span>
    <button type="button" :disabled="reading || store.busy" @click="read">读取对应服务器状态（不重发）</button>
    <strong v-if="data && routeSummary">{{ routeSummary }}</strong>
    <details v-if="data" open>
      <summary>服务器只读结果，请核对</summary>
      <pre>{{ JSON.stringify(data, null, 2) }}</pre>
      <button type="button" @click="release">已核对，解除保存等待</button>
    </details>
    <span v-if="error">{{ error }}</span>
  </section>
</template>
<style scoped>
.configuration-feedback { overflow:auto; max-height:32vh; padding:10px; line-height:1.6; font-size:13px; border:1px solid #c58255; border-radius:6px }
.configuration-feedback > * { margin-inline-end:8px }
.configuration-feedback pre { white-space:pre-wrap; overflow-wrap:anywhere; max-height:18vh; overflow:auto }
</style>
