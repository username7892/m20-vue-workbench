// Render the production personnel components in memory. Every API response is a local fixture.
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'
import { setImmediate as tick } from 'node:timers/promises'
import { nextTick } from 'vue'
import vue from '@vitejs/plugin-vue'
import { build } from 'vite'
import { host, renderer, flatten, content } from './vueHost.js'

async function loadPersonnel() {
  const [{ output }] = await build({
    configFile: false, envFile: false, logLevel: 'error',
    plugins: [vue(), {
      name: 'personnel-test',
      resolveId(id) { if (id.endsWith('personnel-test')) return 'personnel-test' },
      load(id) {
        if (id === 'personnel-test') return `
          export { default as Page } from '/src/m20-console/PersonnelPage.vue'
          export { consoleKey } from '/src/m20-console/store.ts'
          export * from '/src/m20-console/personnel.ts'
        `
      },
    }],
    build: {
      write: false, minify: false, lib: { entry: 'personnel-test', formats: ['cjs'] },
      rollupOptions: { external: ['vue'] },
    },
  })
  const mod = { exports: {} }
  new Function('module', 'exports', 'require', output.find(chunk => chunk.type === 'chunk').code)(
    mod, mod.exports, createRequire(import.meta.url))
  return mod.exports
}
const { Page, consoleKey, emptyPerson, personFields, hasChanges, afterSave, leaveMessage, PersonnelApi } = await loadPersonnel()
const person = (id, name) => ({
  ...emptyPerson(), id, name, active: false, employeeNo: null, revision: 7, createdAt: '2025', updatedAt: '2026',
})
const wait = () => {
  let resolve
  const value = new Promise(done => { resolve = done })
  return { value, resolve }
}
const failure = status => Response.json({ message: '测试错误' }, { status })
const me = '/api/personnel-auth/me'
const list = '/api/personnel'
const a = list + '/a'
const b = list + '/b'
const imports = list + '/imports'

function fixture(t, overrides = {}) {
  const ann = person('a', '甲'), bob = person('b', '乙')
  const replies = {
    [me]: { username: '登记员', role: 'REGISTRAR' },
    '/api/personnel-auth/csrf': { headerName: 'X-CSRF', token: 'mock' },
    '/api/personnel-auth/login': {},
    '/api/personnel-auth/logout': {},
    [list]: { items: [ann, bob], total: 2, page: 0, size: 25 },
    [a]: ann, [b]: bob,
    [a + '/cards']: [], [a + '/photos']: [], [b + '/cards']: [], [b + '/photos']: [],
    ...overrides,
  }
  const calls = [], prompts = [], identities = [], errors = []
  const ui = { confirm: false, resets: 0 }
  const globals = {
    document: { activeElement: null },
    window: Object.assign(new EventTarget(), {
      confirm(text) { prompts.push(text); return ui.confirm },
      prompt() { return '替换卡' },
    }),
    fetch: async (url, init) => {
      const method = init.method || 'GET', path = url.split('?')[0]
      const call = { url, path, method, body: init.body, headers: init.headers }
      calls.push(call)
      const source = replies[method + ' ' + path] ?? replies[path]
      if (source === undefined) throw new Error('未模拟请求 ' + method + ' ' + path)
      const value = typeof source === 'function' ? await source(call) : source
      return value instanceof Response ? value : Response.json(value)
    },
  }
  const original = Object.getOwnPropertyDescriptors(globalThis)
  Object.assign(globalThis, globals)
  const app = renderer.createApp(Page, { onIdentity: name => identities.push(name) })
  app.provide(consoleKey, { resetRfidAccess() { ui.resets++ } })
  app.config.errorHandler = error => errors.push(error)
  const root = host('root')
  const vm = app.mount(root)
  t.after(() => {
    app.unmount()
    for (const key of Object.keys(globals)) {
      if (original[key]) Object.defineProperty(globalThis, key, original[key])
      else delete globalThis[key]
    }
    assert.deepEqual(errors, [])
  })
  async function settle() {
    await nextTick()
    await tick()
    if (errors.length) throw errors[0]
  }
  const nodes = tag => flatten(root).filter(node => node.tagName === tag)
  const button = (title, index = 0) => nodes('BUTTON').filter(node => content(node) === title)[index]
  const field = name => nodes('INPUT').find(node => node.props.name === name || node.props.placeholder === name || node.props['aria-label'] === name)
  async function type(name, value) {
    const input = field(name)
    assert.ok(input && !input.props.disabled, '不可输入 ' + name)
    input.value = value
    input.dispatchEvent(new Event('input'))
    await settle()
  }
  async function click(title, index = 0) {
    const node = button(title, index)
    assert.ok(node && !node.props.disabled, '不可点击 ' + title + '，当前内容为 ' + content(root))
    if (node.props.onClick) node.props.onClick({})
    else node.parent.props.onSubmit(new Event('submit'))
    await settle()
  }
  function unloadProtected() {
    const event = new Event('beforeunload', { cancelable: true })
    Object.defineProperty(event, 'returnValue', { writable: true })
    return !window.dispatchEvent(event)
  }
  const writes = () => calls.filter(call => call.method !== 'GET')
  return Object.assign(ui, { vm, settle, replies, calls, prompts, identities, writes, type, click, button, field,
    unloadProtected, text: () => content(root), nodes })
}

test('six editable fields compare by value, retain false and only merge the submitted snapshot', () => {
  const current = person('a', '旧姓名')
  assert.deepEqual(personFields(current), { ...emptyPerson(), name: '旧姓名', active: false })
  assert.equal(hasChanges({ ...current, employeeNo: '' }, current), false)
  for (const key of Object.keys(emptyPerson())) {
    const next = { ...current, [key]: key === 'active' ? true : '测试' }
    assert.ok(hasChanges(next, current))
    assert.deepEqual(afterSave(next, current, current), personFields(next))
    next[key] = current[key]
    assert.equal(hasChanges(next, current), false)
  }
  assert.equal(leaveMessage(false, false, '退出登录'), '')
  assert.match(leaveMessage(false, false, '退出登录', true), /不会撤销/)
})

test('switching people, new record and logout share one check and never carry pending EPC into the next draft', async t => {
  const ui = fixture(t)
  await ui.settle()
  await ui.click('查看／编辑')
  assert.equal(ui.field('person-name').value, '甲')
  await ui.type('输入读到的EPC', '   ')
  assert.equal(ui.vm.canLeave(), true)
  await ui.type('输入读到的EPC', '卡一')
  assert.equal(ui.vm.canLeave('机器狗管理'), false)
  assert.match(ui.prompts.at(-1), /^还有未绑定的卡号.*机器狗管理/)
  await ui.type('person-name', '甲修改')
  assert.ok(ui.unloadProtected())
  await ui.click('退出')
  await ui.click('新增人员')
  await ui.click('重新加载并核对')
  await ui.click('查看／编辑', 1)
  assert.equal(ui.prompts.length, 5)
  assert.match(ui.prompts.at(-1), /人员资料尚未保存，还有未绑定的卡号/)
  assert.equal(ui.field('输入读到的EPC').value, '卡一')
  assert.equal(ui.field('person-name').value, '甲修改')
  assert.equal(ui.writes().length, 0)
  ui.confirm = true
  await ui.click('查看／编辑', 1)
  assert.equal(ui.field('person-name').value, '乙')
  assert.equal(ui.field('输入读到的EPC').value, '')
  assert.equal(ui.unloadProtected(), false)
  await ui.click('新增人员')
  assert.equal(ui.vm.canLeave(), true)
  await ui.type('person-name', '新建')
  const saved = { ...person('c', '新建'), active: true }
  ui.replies['POST ' + list] = saved
  ui.replies[list] = () => failure(503)
  ui.replies[list + '/c'] = () => failure(503)
  ui.replies[list + '/c/cards'] = []
  ui.replies[list + '/c/photos'] = () => failure(503)
  await ui.click('保存档案')
  assert.equal(ui.writes().length, 1)
  assert.deepEqual(JSON.parse(ui.writes()[0].body), { ...emptyPerson(), name: '新建' })
  assert.equal(ui.writes()[0].headers['X-CSRF'], 'mock')
  assert.match(ui.text(), /档案已保存，列表刷新失败/)
  assert.match(ui.text(), /档案已保存，详情刷新失败/)
  assert.match(ui.text(), /照片列表读取失败/)
  assert.equal(ui.field('person-name').value, '新建')
  ui.replies[list + '/c'] = saved
  await ui.click('重试读取档案')
  await ui.click('重试查询')
  assert.equal(ui.writes().length, 1)
  assert.equal(ui.vm.canLeave(), true)
})

test('edits during a pending save survive and a successful bind preserves the unsaved profile', async t => {
  const ui = fixture(t), pending = wait()
  await ui.settle()
  await ui.click('查看／编辑')
  await ui.type('person-name', '甲一')
  await ui.type('输入读到的EPC', '卡一')
  ui.replies['PUT ' + a] = () => pending.value
  await ui.click('保存档案')
  assert.equal(ui.vm.canLeave(), false)
  assert.equal(ui.prompts.length, 0)
  assert.ok(ui.button('新增人员').props.disabled)
  assert.ok(ui.button('正在保存资料').props.disabled)
  await ui.type('person-name', '甲二')
  assert.deepEqual(JSON.parse(ui.writes()[0].body), { ...emptyPerson(), active: false, name: '甲一', revision: 7 })
  ui.replies[a] = { ...ui.replies[a], revision: 8, name: '甲一' }
  pending.resolve(ui.replies[a])
  await ui.settle()
  assert.equal(ui.field('person-name').value, '甲二')
  await ui.type('person-name', '甲一')
  assert.equal(ui.vm.canLeave(), false)
  assert.match(ui.prompts.at(-1), /^还有未绑定/)
  await ui.type('person-name', '甲三')
  ui.replies['POST ' + a + '/cards'] = {}
  ui.replies[a].revision++
  await ui.click('绑定卡片')
  assert.equal(ui.field('输入读到的EPC').value, '')
  assert.equal(ui.field('person-name').value, '甲三')
  assert.equal(ui.vm.canLeave(), false)
  assert.match(ui.prompts.at(-1), /^人员资料尚未保存，确定/)
  assert.deepEqual(JSON.parse(ui.writes()[1].body), { epc: '卡一', revision: 8 })
  await ui.type('输入读到的EPC', '卡二')
  ui.replies[a].revision += 2
  await ui.click('绑定卡片')
  assert.match(ui.text(), /还发生了其他变更/)
  assert.ok(ui.button('保存档案').props.disabled)
  assert.equal(ui.field('person-name').value, '甲三')
})

test('partial reads do not imply empty results and retries access the failed resource only', async t => {
  const ui = fixture(t, {
    [list]: () => failure(503), [a + '/cards']: () => failure(503),
    [a + '/photos']: [{ id: 'p1' }], [a + '/photos/p1']: () => failure(503),
  })
  await ui.settle()
  assert.match(ui.text(), /人员列表读取失败/)
  assert.doesNotMatch(ui.text(), /共 0 人|暂无人员/)
  ui.replies[list] = { items: [], total: 0, size: 25, page: 0 }
  await ui.click('重试查询')
  assert.match(ui.text(), /暂无人员/)
  ui.replies[list] = { items: [ui.replies[a]], total: 1, size: 25, page: 0 }
  await ui.click('查询')
  await ui.click('查看／编辑')
  assert.match(ui.text(), /卡片读取失败/)
  assert.doesNotMatch(ui.text(), /未绑卡|照片未录入/)
  assert.match(ui.text(), /登记照片 1 \/ 5/)
  assert.match(ui.text(), /缩略图读取失败/)
  assert.ok(ui.field('输入读到的EPC').props.disabled)
  await ui.type('person-name', '草稿')
  const index = ui.calls.length
  ui.replies[a + '/cards'] = []
  await ui.click('重试读取卡片')
  await ui.click('重试缩略图')
  assert.deepEqual(ui.calls.slice(index).map(call => call.path), [a + '/cards', a + '/photos/p1'])
  assert.equal(ui.field('person-name').value, '草稿')
})

test('a wrong identity, stale revision or interrupted save is not reported as success', async t => {
  const ui = fixture(t)
  await ui.settle()
  ui.confirm = true
  for (const result of [{ ...person('b', '保留姓名'), revision: 8 }, person('a', '保留姓名'),
    { ...person('a', '保留姓名'), revision: 8, active: null }, { ...person('a', '另一份返回内容'), revision: 8 },
    failure(408), failure(503)]) {
    await ui.click('查看／编辑')
    await ui.type('person-name', '保留姓名')
    ui.replies['PUT ' + a] = result
    await ui.click('保存档案')
    assert.equal(ui.field('person-name').value, '保留姓名')
    assert.match(ui.text(), /保存结果待核对，请先查询档案/)
    assert.ok(ui.button('保存档案').props.disabled)
    assert.equal(ui.vm.canLeave('机器人'), true)
    assert.match(ui.prompts.at(-1), /写入可能已生效/)
  }
  assert.equal(ui.writes().length, 6)
})

test('version conflict, denied modification and failed logout keep the draft', async t => {
  const ui = fixture(t, { '/api/personnel-auth/logout': () => failure(503) })
  await ui.settle()
  await ui.click('查看／编辑')
  await ui.type('person-name', '待处理')
  ui.replies['PUT ' + a] = () => failure(403)
  await ui.click('保存档案')
  assert.match(ui.text(), /无权修改/)
  ui.replies['PUT ' + a] = () => failure(409)
  await ui.click('保存档案')
  assert.match(ui.text(), /版本.*冲突/)
  await ui.click('重新加载并核对')
  assert.match(ui.text(), /版本.*冲突/)
  ui.confirm = true
  await ui.click('退出')
  assert.equal(ui.field('person-name').value, '待处理')
  assert.match(ui.text(), /退出未完成/)
  assert.equal(ui.resets, 0)
  ui.replies['/api/personnel-auth/logout'] = {}
  await ui.click('退出')
  assert.equal(ui.field('person-name'), undefined)
  assert.equal(ui.resets, 1)
  assert.deepEqual(ui.identities, ['登记员', null])
  assert.equal(ui.unloadProtected(), false)
})

test('older detail or list responses, including obsolete 401s, cannot close the active record', async t => {
  const detail = wait(), cards = wait(), query = wait()
  const ui = fixture(t, { [a]: () => detail.value, [a + '/cards']: () => cards.value })
  await ui.settle()
  await ui.click('查看／编辑')
  assert.match(ui.text(), /正在读取档案/)
  assert.equal(ui.field('person-name'), undefined)
  await ui.click('查看／编辑', 1)
  await ui.type('person-name', '乙的输入')
  ui.replies[list] = () => query.value
  await ui.click('查询')
  ui.replies[list] = { items: [ui.replies[b]], page: 0, size: 25, total: 1 }
  await ui.click('查询')
  detail.resolve(person('a', '迟到资料'))
  cards.resolve(failure(401))
  query.resolve(failure(503))
  await ui.settle()
  assert.equal(ui.field('person-name').value, '乙的输入')
  assert.match(ui.text(), /共 1 人/)
  assert.doesNotMatch(ui.text(), /迟到资料|读取失败/)
  assert.equal(ui.resets, 0)
})

test('checking credentials, restricted sessions and read-only accounts cannot enter edit paths', async t => {
  const check = wait()
  const ui = fixture(t, { [me]: () => check.value })
  await ui.settle()
  assert.match(ui.text(), /正在检查登录状态/)
  assert.equal(ui.button('登录'), undefined)
  check.resolve(failure(503))
  await ui.settle()
  assert.match(ui.text(), /人员服务不可用/)
  assert.doesNotMatch(ui.text(), /密码错误|暂无人员/)
  ui.replies[me] = () => failure(403)
  await ui.click('重新检查登录状态')
  assert.match(ui.text(), /无权查看人员档案/)
  ui.replies[me] = { username: '只读', role: 'VIEWER' }
  await ui.click('重新检查登录状态')
  await ui.click('查看')
  assert.ok(ui.field('person-name').props.disabled)
  for (const action of ['账号管理', '保存档案', '绑定卡片', '新增人员', '批量登记']) assert.equal(ui.button(action), undefined)
  assert.equal(ui.vm.canLeave(), true)
  assert.deepEqual(ui.writes(), [])
})

async function chooseFile(ui) {
  const input = ui.field('选择登记文件')
  assert.ok(input && !input.props.disabled)
  input.props.onChange({ target: { files: [new Blob(['name\n模拟人员'])] } })
  await ui.settle()
}

test('import previews do not save, error rows cannot be committed and commit retains the personal draft', async t => {
  const ui = fixture(t), commit = wait()
  const preview = { id: 'batch', created: 1, updated: 0, errorCount: 0, errors: [] }
  const previewPath = imports + '/preview', commitPath = imports + '/batch/commit'
  ui.replies[previewPath] = { ...preview, errorCount: 1, errors: [{ line: 2, message: '工号重复' }] }
  ui.replies[commitPath] = () => commit.value
  await ui.settle()
  await ui.click('查看／编辑')
  await ui.type('person-name', '个人草稿')
  await ui.click('批量登记')
  await chooseFile(ui)
  assert.match(ui.text(), /工号重复/)
  assert.ok(ui.button('确认导入').props.disabled)
  ui.replies[previewPath] = preview
  await chooseFile(ui)
  await ui.click('确认导入')
  assert.deepEqual(ui.writes().map(call => call.path), [previewPath, previewPath])
  ui.confirm = true
  await ui.click('确认导入')
  assert.equal(ui.vm.canLeave(), false)
  for (const action of ['退出', '批量登记', '确认导入', '新增人员']) assert.ok(ui.button(action).props.disabled)
  const index = ui.calls.length
  commit.resolve({})
  await ui.settle()
  assert.match(ui.text(), /导入完成/)
  assert.deepEqual(ui.calls.slice(index).map(call => call.path), [list])
  assert.equal(ui.field('person-name').value, '个人草稿')
  assert.deepEqual(ui.writes().map(call => call.path), [previewPath, previewPath, commitPath])
})

test('import 401 immediately clears sensitive state, and a previous session cannot expire the new one', async t => {
  const oldImage = wait()
  const ui = fixture(t, {
    [imports + '/preview']: () => failure(401), [a + '/photos']: [{ id: 'p1' }], [a + '/photos/p1']: () => oldImage.value,
  })
  await ui.settle()
  await ui.click('查看／编辑')
  await ui.type('person-name', '个人草稿')
  await ui.type('输入读到的EPC', '测试卡号')
  await ui.type('姓名／工号', '敏感查询')
  await ui.click('批量登记')
  await chooseFile(ui)
  assert.equal(ui.unloadProtected(), false)
  assert.match(ui.text(), /登录状态已失效/)
  assert.doesNotMatch(ui.text(), /个人草稿|登记员|甲|乙/)
  assert.equal(ui.field('输入读到的EPC'), undefined)
  assert.equal(ui.prompts.length, 0)
  assert.equal(ui.resets, 1)
  assert.deepEqual(ui.writes().map(call => call.path), [imports + '/preview'])
  ui.replies[me] = { username: '新账号', role: 'VIEWER' }
  ui.replies[list] = { items: [], total: 0, page: 0, size: 25 }
  await ui.click('登录')
  oldImage.resolve(failure(401))
  await ui.settle()
  assert.match(ui.text(), /新账号/)
  assert.equal(ui.field('姓名／工号').value, '')
  assert.deepEqual(ui.identities, ['登记员', null, '新账号'])
  assert.equal(ui.resets, 2)
})

test('an active thumbnail 401 revokes the entire session, including an open draft', async t => {
  const image = wait()
  const ui = fixture(t, { [a + '/photos']: [{ id: 'one' }], [a + '/photos/one']: () => image.value })
  await ui.settle()
  await ui.click('查看／编辑')
  await ui.type('person-name', '草稿')
  image.resolve(failure(401))
  await ui.settle()
  assert.equal(ui.field('person-name'), undefined)
  assert.match(ui.text(), /人员管理登录/)
  assert.equal(ui.prompts.length, 0)
  assert.equal(ui.resets, 1)
})

test('disposal or cancellation while awaiting CSRF prevents the eventual write', async t => {
  const requests = []
  let token
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url)
    return token.value
  })
  for (const abortClient of [true, false]) {
    token = wait()
    const api = new PersonnelApi()
    const controller = new AbortController()
    const write = api.request(list, 'POST', {}, controller.signal)
    if (abortClient) api.dispose()
    else controller.abort()
    token.resolve(Response.json({ headerName: 'X-CSRF', token: 'test' }))
    await assert.rejects(write)
  }
  assert.deepEqual(requests, ['/api/personnel-auth/csrf', '/api/personnel-auth/csrf'])
})

test('card changes and photo operations retain edits, advance only verified revisions and release image URLs', async t => {
  const cards = a + '/cards', photos = a + '/photos'
  const revoked = []
  t.mock.method(URL, 'createObjectURL', () => 'blob:personnel-image')
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url))
  const ui = fixture(t, { [cards]: [{ id: 'card', epc: '旧卡', unboundAt: null }] })
  ui.confirm = true
  await ui.settle()
  await ui.click('查看／编辑')
  await ui.type('person-name', '草稿')
  await ui.type('输入读到的EPC', '未绑定的输入')
  ui.replies['POST ' + cards + '/replace'] = {}
  ui.replies[a].revision++
  await ui.click('换卡')
  assert.deepEqual(JSON.parse(ui.writes()[0].body), { bindingId: 'card', epc: '替换卡', revision: 7 })
  ui.replies['DELETE ' + cards + '/card'] = {}
  ui.replies[a].revision++
  ui.replies[cards] = []
  await ui.click('解绑')
  assert.equal(ui.writes()[1].url, cards + '/card?revision=8')
  ui.replies['POST ' + photos] = {}
  ui.replies[a].revision++
  ui.replies[photos] = [{ id: 'photo', createdAt: '测试日期' }]
  ui.replies[photos + '/photo'] = () => new Response(new Blob(['image']))
  const upload = ui.nodes('INPUT').find(node => node.props.accept === 'image/jpeg,image/png')
  upload.props.onChange({ target: { files: [new Blob(['test'], { type: 'image/jpeg' })] } })
  await ui.settle()
  assert.equal(ui.writes()[2].body.get('revision'), '9')
  assert.equal(ui.nodes('IMG').length, 1)
  ui.replies['DELETE ' + photos + '/photo'] = {}
  ui.replies[a].revision++
  ui.replies[photos] = []
  await ui.click('删除照片')
  assert.equal(ui.writes()[3].url, photos + '/photo?revision=10')
  assert.deepEqual(revoked, ['blob:personnel-image'])
  assert.equal(ui.field('person-name').value, '草稿')
  assert.equal(ui.field('输入读到的EPC').value, '未绑定的输入')
  assert.match(ui.text(), /修订 11/)
})

test('a successful logout hides administrator controls and rejects responses from the old account', async t => {
  const deferred = wait()
  const ui = fixture(t, { [me]: { username: '管理员', role: 'ADMIN' }, '/api/personnel-auth/accounts': () => deferred.value })
  await ui.settle()
  await ui.click('账号管理')
  assert.ok(ui.button('创建账号').props.disabled)
  await ui.click('退出')
  assert.equal(ui.field('新账号'), undefined)
  ui.replies[me] = { username: '登记员', role: 'REGISTRAR' }
  await ui.click('登录')
  deferred.resolve([{ username: '隐私账号', role: 'ADMIN', active: true }])
  await ui.settle()
  assert.equal(ui.button('账号管理'), undefined)
  assert.doesNotMatch(ui.text(), /隐私账号|管理员/)
})

test('forbidden person and card reads expose no restricted details or mutation controls', async t => {
  const ui = fixture(t, { [a]: () => failure(403), [a + '/cards']: [{ id: 'x', epc: '受限EPC' }],
    [b + '/cards']: () => failure(403) })
  await ui.settle()
  await ui.click('查看／编辑')
  assert.match(ui.text(), /无权查看人员详情/)
  assert.doesNotMatch(ui.text(), /受限EPC/)
  assert.equal(ui.field('person-name'), undefined)
  assert.equal(ui.button('绑定卡片'), undefined)
  await ui.click('查看／编辑', 1)
  assert.equal(ui.field('person-name').value, '乙')
  assert.match(ui.text(), /无权查看该项信息/)
  assert.ok(ui.button('绑定卡片').props.disabled)
  assert.deepEqual(ui.writes(), [])
})
