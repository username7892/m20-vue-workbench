import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { setImmediate as tick } from 'node:timers/promises'
import { nextTick } from 'vue'
import { host, loadApp, renderer, flatten, content, memoryStorage } from './vueHost.js'

test('检测与自动扫描只应用已核对的草稿，预览不写入', async t => {
  const location = new URL('https://test.invalid/?view=m20-settings')
  const update = (_, __, url) => { location.href = url }
  const window = Object.assign(new EventTarget(), {
    location, setInterval, clearInterval, setTimeout, clearTimeout, scrollTo() {}, confirm: () => true,
    matchMedia: () => new EventTarget(), history: { pushState: update, replaceState: update },
  })
  const path = '/api/detections/armed'
  const automatic = '/api/rfid/auto-scan'
  const reads = {
    '/api/system/health': {status:'UP',controlEnabled:true}, '/api/robot/status': {reachable:true,stale:false,chargeState:0},
    '/api/m20-detection/source': { camera:'front', current:'front' },
    '/api/tasks/active': null, '/api/detections': {enabled:false,items:[]}, '/api/system/video': {},
    '/api/rfid/status': {online:false,status:'WAITING',tags:[]}, '/api/rfid/scans/current': {online:true,job:null},
    [path]: {
      yolo: false, cameras: {front:true, rear:true, lowlight:true, extra:true},
      detectorReady: {front:true, rear:true, lowlight:false},
    },
    [automatic]: {enabled:false,serverManaged:false},
  }
  const readsLog = [], writes = [], leases = []
  let nextRead, nextWrite
  const globals = {
    location, window, sessionStorage: memoryStorage(), localStorage: memoryStorage(),
    document: Object.assign(new EventTarget(), { documentElement: host('html'), querySelector: () => null }),
    EventSource: class { close() {} }, ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    fetch: async (url, init = {}) => {
      if (url === '/api/m20-detection/preview' && init.method === 'PUT') {
        leases.push(JSON.parse(init.body))
        return Response.json({ ready: true })
      }
      if (init.method && init.method !== 'GET') {
        writes.push([init.method, url, JSON.parse(init.body)])
        assert.ok(init.headers.get('X-Request-Id'))
        const result = nextWrite
        nextWrite = undefined
        return result || Response.json({error:'意外写入'}, {status:403})
      }
      readsLog.push(url)
      if (url === path && nextRead) {
        const result = nextRead
        nextRead = undefined
        return result
      }
      if (!(url in reads)) return Response.json({error:'隔离测试未配置'}, {status:503})
      return reads[url] === null ? new Response(null,{status:204}) : Response.json(reads[url])
    },
  }
  const original = Object.getOwnPropertyDescriptors(globalThis)
  Object.assign(globalThis, globals)
  let app
  t.after(() => {
    app?.unmount()
    for (const key of Object.keys(globals)) {
      if (original[key]) Object.defineProperty(globalThis, key, original[key])
      else delete globalThis[key]
    }
  })
  const root = host('root')
  const errors = []
  const byId = id => flatten(root).find(node => node.props['data-testid'] === id)
  const settle = async () => {
    await nextTick()
    await tick()
    if (errors.length) throw errors[0]
  }
  const open = async view => {
    location.search = 'view=' + view
    window.dispatchEvent(new Event('popstate'))
    await settle()
  }
  const click = async id => {
    const button = byId(id) ?? flatten(root).find(n => n.tagName === 'BUTTON' && content(n) === id)
    assert.ok(button && !button.props.disabled, id + ' missing or disabled: ' + content(root))
    button.props.onClick({})
    await settle()
  }
  const change = async (id, checked) => {
    const input = byId(id)
    assert.ok(input && !input.props.disabled, id + ' missing or disabled: ' + content(root))
    input.props.onChange({target:{checked}})
    await settle()
  }
  const dirty = () => !window.dispatchEvent(new Event('beforeunload', {cancelable:true}))
  const checked = id => byId(id)?.props.checked
  const status = () => content(byId('settings-status'))
  const setting = reads[path]
  const apply = () => click('settings-apply')
  const reload = () => click('settings-reload')
  app = renderer.createApp(await loadApp())
  app.config.errorHandler = err => errors.push(err)
  app.mount(root)
  await settle()

  await t.test('预览、后退、外观与 RFID 往返分别保留编辑值', async () => {
    assert.equal(dirty(), false)
    assert.equal(byId('settings-apply').props.disabled, true)
    await change('yolo-gate', true)
    assert.match(status(), /尚未应用 · 1 项修改/)
    assert.equal(content(byId('yolo-gate-current')), '已生效值关')
    await change('yolo-gate', false)
    assert.equal(dirty(), false)
    await change('yolo-gate', true)
    await change('camera-rear', false)
    const count = readsLog.filter(item => item === path).length
    await click('刷新状态')
    assert.equal(readsLog.filter(item => item === path).length, count)
    await click('settings-preview')
    assert.equal(location.searchParams.get('focus'), 'detection')
    assert.equal(dirty(), true)
    await click('返回检测设置')
    assert.equal(checked('yolo-gate'), true)
    assert.equal(checked('camera-rear'), false)
    assert.match(status(), /2 项修改/)
    await open('settings')
    await open('rfid')
    assert.equal(checked('auto-rfid'), false)
    await change('auto-rfid', true)
    await reload()
    assert.equal(checked('auto-rfid'), true)
    await open('m20-settings')
    assert.match(status(), /2 项修改/)
    window.confirm = () => false
    await click('settings-discard')
    assert.equal(checked('yolo-gate'), true)
    window.confirm = () => true
    await click('settings-discard')
    assert.equal(checked('yolo-gate'), false)
    assert.equal(dirty(), true)
    await open('rfid')
    assert.equal(checked('auto-rfid'), true)
    await click('settings-discard')
    assert.equal(dirty(), false)
    assert.deepEqual(writes, [])
  })

  await t.test('预览与普通监控间前进后退不恢复临时选源，也不覆盖常用分屏', async () => {
    const wall = JSON.stringify({ count: 2, selected: 1,
      windows: ['vendor:front', 'vendor:rear', '', ''].map(sourceId => ({ sourceId })) })
    localStorage.setItem('m20-video-wall-v1', wall)
    reads['/api/detections'].webrtcUrls = { front: 'https://test.invalid/front' }
    await open('m20-settings')
    await click('settings-preview')
    const select = () => byId('video-select-1')
    assert.equal(select().value, '')
    assert.equal(leases.length, 0)
    select().props.onChange({ target: { value: 'detected:front' } })
    await settle()
    assert.deepEqual(leases.map(it => it.enabled), [true])
    await click('视频监控')
    assert.equal(select().value, 'vendor:front')
    assert.equal(byId('video-select-2').value, 'vendor:rear')
    assert.deepEqual(leases.map(it => it.enabled), [true, false])
    assert.equal(leases[0].token, leases[1].token)
    await open('video&focus=detection')
    assert.equal(select().value, '')
    assert.equal(leases.length, 2)
    assert.equal(localStorage.getItem('m20-video-wall-v1'), wall)
    await click('返回检测设置')
    assert.deepEqual(writes, [])
    delete reads['/api/detections'].webrtcUrls
  })

  await t.test('充电或预览服务离线时不申请识别租约', async () => {
    const previous = leases.length
    reads['/api/detections'].webrtcUrls = { front: '/media/camera-front-detected/' }
    for (const charging of [true,false]) {
      reads['/api/robot/status'].chargeState = charging ? 2 : 0
      if (!charging) delete reads['/api/m20-detection/source']
      await open('video&focus=detection')
      byId('video-select-1').props.onChange({ target: { value: 'detected:front' } })
      await settle()
      assert.match(content(byId('preview-issue')), charging ? /充电/ : /Jetson/)
      assert.equal(leases.length, previous)
      await click('返回检测设置')
    }
    delete reads['/api/detections'].webrtcUrls
    reads['/api/m20-detection/source'] = { camera:'front', current:'front' }
  })

  await t.test('应用前远端修改提示合并，只写四项，检测可用性不参与修改计数', async () => {
    await open('m20-settings')
    await change('yolo-gate', true)
    setting.detectorReady.lowlight = true
    await reload()
    assert.match(status(), /1 项修改/)
    assert.equal(byId('settings-conflict'), undefined)
    setting.cameras.rear = false
    await apply()
    assert.deepEqual(writes, [])
    assert.ok(byId('settings-conflict'))
    assert.equal(byId('settings-apply').props.disabled, true)
    assert.match(status(), /1 项修改/)
    await click('settings-keep')
    assert.equal(checked('camera-rear'), false)
    assert.equal(checked('yolo-gate'), true)
    const confirmed = { ...setting, yolo:true }
    nextWrite = Response.json(confirmed)
    const twice = byId('settings-apply').props.onClick
    twice({}); twice({})
    await settle()
    assert.deepEqual(writes, [['POST',path,{yolo:true,cameras:{front:true,rear:false,lowlight:true}}]])
    Object.assign(setting, confirmed)
    assert.equal(dirty(), false)
    assert.match(content(root), /检测设置已应用/)
    await change('camera-rear', true)
    setting.cameras.rear = true
    await apply()
    assert.equal(writes.length, 1)
    assert.match(content(root), /当前设置已与草稿一致/)
  })

  await t.test('重读失败保留草稿，旧 GET 迟到、应用前离开均不发出写入', async () => {
    await change('camera-front', false)
    nextRead = Response.json({error:'模拟读取失败'}, {status:503})
    await reload()
    assert.equal(checked('camera-front'), false)
    assert.match(content(root), /当前未核实/)
    assert.equal(byId('settings-apply').props.disabled, true)
    const stale = Promise.withResolvers()
    nextRead = stale.promise
    await reload()
    await reload()
    stale.resolve(Response.json({...setting,yolo:false}))
    await settle()
    assert.equal(checked('yolo-gate'), true)
    assert.equal(byId('settings-conflict'), undefined)
    const slow = Promise.withResolvers()
    nextRead = slow.promise
    await apply()
    await open('rfid')
    slow.resolve(Response.json(setting))
    await open('m20-settings')
    assert.equal(writes.length, 1)
    assert.equal(checked('camera-front'), false)
  })

  await t.test('明确拒绝、合法差异和延迟提交，回到页面才重读', async () => {
    nextWrite = Response.json({error:'无权执行'},{status:403})
    await apply()
    assert.match(content(root), /无权执行/)
    assert.equal(dirty(), true)
    nextWrite = Response.json(setting)
    await apply()
    assert.match(content(root), /服务端返回值与提交不同/)
    assert.equal(checked('camera-front'), false)
    assert.equal(byId('settings-apply').props.disabled, true)
    await click('settings-keep')
    const save = Promise.withResolvers()
    nextWrite = save.promise
    await apply()
    const count = readsLog.filter(item => item === path).length
    await open('settings')
    await open('m20-settings')
    assert.equal(readsLog.filter(item => item === path).length, count)
    setting.cameras.front = false
    save.resolve(Response.json(setting))
    await settle()
    assert.equal(dirty(), false)
    assert.equal(checked('camera-front'), false)
    assert.equal(readsLog.filter(item => item === path).length, count + 1)
  })

  await t.test('自动扫描不写后台管理标记，未确认差异和后台接管均不报成功', async () => {
    await open('rfid')
    assert.doesNotMatch(content(root), /检测设置已应用/)
    await change('auto-rfid', true)
    nextWrite = Response.json(reads[automatic])
    await apply()
    assert.deepEqual(writes.at(-1), ['POST',automatic,{enabled:true}])
    assert.equal(checked('auto-rfid'), true)
    assert.match(content(root), /服务端返回值与提交不同/)
    await click('settings-keep')
    reads[automatic].serverManaged = true
    const length = writes.length
    await apply()
    assert.equal(writes.length, length)
    assert.equal(byId('auto-rfid').props.disabled,true)
    assert.match(content(root), /后台管理/)
    await click('settings-discard')
    assert.equal(dirty(), false)
  })

  await t.test('读取及提交的 401 分别清除两份草稿，不自动重试', async () => {
    reads[automatic].serverManaged = false
    await reload()
    for (const phase of ['GET','POST']) {
      await open('rfid')
      assert.equal(checked('auto-rfid'), false)
      await change('auto-rfid', true)
      await open('m20-settings')
      await change('yolo-gate', false)
      const count = readsLog.filter(item => item === path).length
      const expired = Response.json({error:'模拟会话失效'}, {status:401})
      if (phase === 'GET') {
        nextRead = expired
        await reload()
      } else {
        nextWrite = expired
        await apply()
      }
      assert.equal(readsLog.filter(item => item === path).length, count + 1)
      assert.equal(dirty(), false)
      assert.equal(byId('yolo-gate'), undefined)
      assert.match(content(root), /登录已失效/)
      await reload()
      assert.equal(checked('yolo-gate'), true)
    }
  })

  await t.test('未决提交只能手动核对，重读失败立即撤销解除入口', async () => {
    await open('m20-settings')
    await change('yolo-gate', false)
    nextWrite = Response.json({error:'未知'},{status:503})
    await apply()
    assert.equal(dirty(), true)
    assert.equal(byId('settings-release'), undefined)
    await open('rfid')
    await reload()
    assert.equal(byId('settings-release'), undefined)
    await open('m20-settings')
    assert.equal(byId('settings-release'), undefined)
    await reload()
    assert.ok(byId('settings-release'))
    nextRead = Response.json({error:'测试失败'},{status:503})
    await reload()
    assert.equal(byId('settings-release'), undefined)
    await click('settings-discard')
    assert.equal(dirty(), false)
    assert.match(content(root), /结果待核对/)
    assert.ok(sessionStorage.getItem('m20-v2-settings-pending'))
    await reload()
    const submitted = writes.length
    window.confirm = () => {
      setting.cameras.rear = !setting.cameras.rear
      return true
    }
    await click('settings-release')
    assert.ok(sessionStorage.getItem('m20-v2-settings-pending'))
    assert.equal(byId('settings-release'), undefined)
    assert.equal(checked('camera-rear'), setting.cameras.rear)
    window.confirm = () => true
    await reload()
    await click('settings-release')
    assert.equal(sessionStorage.getItem('m20-v2-settings-pending'), null)
    assert.equal(writes.length, submitted)
  })
})
