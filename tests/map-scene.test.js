// The browser and both map services are in memory. Only the two rendering
// components are replaced here, so their completion can be delayed independently.
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { setImmediate as tick } from 'node:timers/promises'
import { nextTick } from 'vue'
import { host, loadApp, renderer, flatten, content, memoryStorage } from './vueHost.js'

const components = {
  'PointCloudPreview.vue': `<script setup>
    import {watch} from 'vue'
    const props = defineProps(['mapId'])
    const emit = defineEmits(['cloudState'])
    function report(phase) { emit('cloudState',{id:props.mapId,phase,message:phase==='error'?'点云读取失败':''}) }
    watch(()=>props.mapId,()=>report('loading'),{immediate:true})
  </script><template><button data-testid="cloud-ready" @click="report('ready')">{{mapId}}</button>
    <button data-testid="cloud-error" @click="report('error')"/></template>`,
  'MapWorkspace.vue': `<script setup>
    import {watch} from 'vue'
    const props = defineProps(['selectedReading','routeMode','activeReading','getActiveReading','refreshReadings','now'])
    const emit = defineEmits(['gridState'])
    function report(phase) {
      const id=props.selectedReading?.id||''
      emit('gridState',{selectedId:id,displayedId:phase==='ready'?id:'',phase,signature:id,message:phase==='error'?'栅格加载失败':''})
    }
    watch(()=>props.selectedReading?.id,()=>report('loading'),{immediate:true})
  </script><template><button data-testid="grid-ready" @click="report('ready')"/>
    <button data-testid="grid-error" @click="report('error')"/></template>`,
}

test('地图场景区分候选、实际渲染和活动图，预览仅保存选择，应用确认后重新读取两处地图', async t => {
  const location = new URL('https://test.invalid/?view=maps')
  const update = (_, __, url) => { location.href = url }
  const window = Object.assign(new EventTarget(), {
    location, setInterval, clearInterval, setTimeout, clearTimeout, scrollTo() {}, confirm: () => false,
    matchMedia: () => new EventTarget(), history: { pushState: update, replaceState: update },
  })
  const reads = {
    '/api/system/health': {time:new Date().toISOString(),status:'UP',controlEnabled:true}, '/api/robot/status': {observedAt:new Date().toISOString(),reachable:true,stale:false},
    '/api/internal/session': {mapping:false}, '/api/routes': [], '/api/workbench/route-maps': [],
    '/api/patrol/schedule': {enabled:false,state:'DISABLED'}, '/api/tasks/active': null,
  }
  const catalog = '/api/workbench/maps'
  const list = '/api/map/available'
  const names = ['A','B','C']
  function maps(selected = 'A', active = 'A') {
    reads[list] = names.map(id => ({id,selected:id===selected,active:id===active}))
    reads[catalog] = { maps:names, activeId:active }
  }
  const writes = []
  const calls = []
  let accepted = true
  let nextPreview = 204
  const globals = {
    window, location, localStorage: memoryStorage(), sessionStorage: memoryStorage(),
    document: Object.assign(new EventTarget(), { documentElement: host('html'), querySelector: () => null }),
    EventSource: class { close() {} }, ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    fetch: async (path, init = {}) => {
      if (init.method && init.method !== 'GET') {
        writes.push([init.method, path])
        if (path === '/api/map/selected/B') {
          if (nextPreview !== 204) return Response.json({error:'测试拒绝'},{status:nextPreview})
          if (accepted) maps('B')
          return new Response(null, {status:204})
        }
        if (path === '/api/internal/operations') return Response.json({accepted:true,mapping:false})
        throw Error('unexpected write')
      }
      calls.push(path)
      if (!Object.hasOwn(reads,path)) return Response.json({error:'测试服务未配置'},{status:503})
      return reads[path] === null ? new Response(null,{status:204}) : Response.json(reads[path])
    },
  }
  let app
  const original = Object.getOwnPropertyDescriptors(globalThis)
  Object.assign(globalThis, globals)
  t.after(() => {
    app?.unmount()
    for (const key of Object.keys(globals)) {
      if (original[key]) Object.defineProperty(globalThis,key,original[key])
      else delete globalThis[key]
    }
  })
  const root = host('root')
  const errors = []
  const settle = async () => {
    await nextTick()
    await tick()
    if (errors.length) throw errors[0]
  }
  const byId = id => flatten(root).find(n => n.props['data-testid'] === id)
  const click = async id => {
    const node = byId(id)
    assert.ok(node && !node.props.disabled, id + ' missing/disabled ' + content(root))
    node.props.onClick({})
    await settle()
  }
  const refresh = () => click('map-refresh')
  const select = async id => {
    const node = byId('map-candidate')
    for (const option of node.options) option.selected = option.props.value === id
    node.dispatchEvent(new Event('change'))
    await settle()
  }
  const hint = () => content(byId('map-preview-hint') || host('empty'))
  app = renderer.createApp(await loadApp({}, components))
  app.config.errorHandler = error => errors.push(error)
  app.mount(root)
  await settle()
  assert.match(content(root),/地图列表读取失败/)
  assert.doesNotMatch(content(root),/暂无可用地图/)
  assert.equal(byId('rfid-current'), undefined)
  await click('status-details')
  assert.ok(byId('rfid-current'))
  await click('status-details')
  const now = new Date().toISOString()
  reads['/api/detections'] = {
    enabled:true, localizationReady:true, updatedAt:now, ttlSeconds:60,
    items:[{id:'1',camera:'front',observedAt:now,receivedAt:now,safetyStatus:'NO_HELMET'}],
  }
  reads[list] = []
  await refresh()
  assert.match(content(root),/暂无可用地图/)
  assert.match(content(byId('helmet-current')), /未戴安全帽/)
  assert.match(content(byId('helmet-alert')), /待确认/)
  await click('helmet-ack')
  assert.match(content(byId('helmet-alert')), /已确认（仅已读）/)
  assert.equal(byId('rfid-current'), undefined)
  maps()
  await refresh()
  await click('grid-ready')
  assert.equal(content(byId('map-active-label')),'A')
  assert.equal(content(byId('map-grid-label')),'A')
  assert.equal(byId('map-preview').props.disabled,true)
  await select('B')
  assert.match(hint(),/正在加载 B/)
  await click('cloud-error')
  assert.doesNotMatch(hint(),/点击「预览」/)
  assert.equal(byId('map-preview').props.disabled,false)
  await click('cloud-ready')
  assert.match(hint(),/点云已显示 B，栅格仍是 A。点击「预览」/)
  await click('map-open')
  reads['/api/tasks/active'] = {status:'RUNNING'}
  await refresh()
  assert.equal(byId('map-preview').props.disabled,true)
  assert.match(content(root),/任务运行中/)
  assert.doesNotMatch(hint(),/点击「预览」/)
  reads['/api/tasks/active'] = null
  await refresh()
  assert.deepEqual(writes,[])

  nextPreview = 403
  await click('map-preview')
  assert.match(hint(),/测试拒绝/)
  nextPreview = 204
  accepted = false
  await click('map-preview')
  assert.match(hint(),/已提交预览 B，当前仍为 A/)
  accepted = true
  await click('map-preview')
  assert.equal(writes.length,3)
  assert.match(content(byId('map-grid-label')),/加载中/)
  await click('grid-error')
  assert.match(hint(),/栅格加载失败/)
  assert.doesNotMatch(content(root),/服务器已保存/)
  await select('C')
  await click('grid-ready')
  await click('cloud-ready')
  assert.match(hint(),/点云已显示 C，栅格仍是 B/)
  await select('B')
  await click('cloud-ready')
  assert.match(hint(),/正在预览 B，机器人使用 A/)
  maps('C')
  await refresh()
  await click('grid-ready')
  assert.match(hint(),/点云已显示 B，栅格仍是 C/)

  reads[catalog].activeId='B'
  await refresh()
  assert.match(content(root),/地图服务显示 A，地图目录显示 B/)
  assert.equal(content(byId('map-active-label')),'待核对')
  for (const id of ['map-switch','map-delete','map-rename']) assert.ok(byId(id).props.disabled)
  assert.equal(byId('map-preview').props.disabled,false)
  maps('C')
  reads[list][1].selected=true
  await refresh()
  assert.equal(content(byId('map-grid-label')),'待核对')
  assert.ok(byId('map-delete').props.disabled)
  maps('C')
  await refresh()
  await click('map-switch') // cancelled
  const before = calls.length
  window.confirm = message => {
    assert.match(message,/当前活动地图 A，目标地图 B.*重启定位/)
    maps('C','B')
    return true
  }
  await click('map-switch')
  assert.ok(calls.slice(before).includes(catalog) && calls.slice(before).includes(list))
  assert.match(content(root),/本次未提交/)
  assert.deepEqual(writes, Array.from({length:3},()=>['PUT','/api/map/selected/B']))
  maps('C')
  await refresh()
  window.confirm = () => true
  await click('map-switch')
  assert.deepEqual(writes[3], ['POST','/api/internal/operations'])
  assert.equal(writes.length,4)
  assert.equal(JSON.parse(sessionStorage.getItem('m20-workbench-map-switch')).id,'B')
})
