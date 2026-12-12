import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'
import { setImmediate as tick } from 'node:timers/promises'
import { build } from 'vite'
import vue from '@vitejs/plugin-vue'
import { h, ref } from 'vue'
import { host, renderer, content, flatten } from './vueHost.js'

// Mount the preview itself, leaving the first rendered frame under test control.
async function loadPreview(createView) {
  const [bundle] = await build({
    configFile: false, envFile: false, logLevel: 'error',
    plugins: [vue(), {
      name: 'defer-cloud-frame',
      load(id) {
        if (id.endsWith('/pointCloudView.ts')) return 'export const createPointCloudView = createView'
      },
    }],
    build: {
      lib: { entry: 'src/m20-console/PointCloudPreview.vue', formats: ['cjs'] },
      write: false, minify: false,
      rollupOptions: { external: ['vue', /^three/], output: { inlineDynamicImports: true } },
    },
  })
  const mod = { exports: {} }
  const code = bundle.output.find(chunk => chunk.type === 'chunk').code
  new Function('module', 'exports', 'require', 'createView', code)(mod, mod.exports, createRequire(import.meta.url), createView)
  return mod.exports.default || mod.exports
}

test('point cloud readiness requires the current first frame and preserves read-only fallback semantics', async t => {
  const frames = []
  const Preview = await loadPreview((slot, xyz, size, callbacks) => {
    const view = { ...callbacks, dispose() { this.disposed = true } }
    frames.push(view)
    return view
  })
  const root = host('root')
  const id = ref('B')
  const states = []
  const current = () => states.at(-1)
  const calls = []
  const map = { B: 200, C: 200, D: 404, E: 204, F: 503 }
  const late = Promise.withResolvers()
  const original = { fetch: globalThis.fetch, document: globalThis.document }
  globalThis.document = new EventTarget()
  globalThis.fetch = async (path, init) => {
    calls.push([path, init.method || 'GET'])
    if (path === '/api/map/point-cloud/slow') return late.promise
    const status = map[path.split('/').at(-1)] ?? (path.includes('/D/') ? 404 : 503)
    return new Response(status === 200 ? new Float32Array([1, 2, 3]) : null, { status })
  }
  const app = renderer.createApp(() => h(Preview, { mapId: id.value, onCloudState: state => states.push(state) }))
  t.after(() => {
    app.unmount()
    Object.assign(globalThis, original)
  })
  app.mount(root)
  async function select(value) {
    id.value = value
    await tick()
  }
  await tick()
  assert.equal(current().phase, 'loading')
  await select('C')
  await select('B')
  assert.equal(frames[0].disposed, true)
  frames[0].onFirstFrame()
  frames[1].onError()
  assert.equal(current().phase, 'loading')
  frames[2].onFirstFrame()
  await tick()
  assert.deepEqual(current(), { id: 'B', phase: 'ready', message: '' })
  assert.match(content(root), /1 点/)

  flatten(root).find(n => n.tagName === 'BUTTON' && content(n) === '刷新').props.onClick()
  await tick()
  frames[2].onFirstFrame()
  assert.equal(current().phase, 'loading')
  frames[3].onError()
  assert.equal(frames[3].disposed, true)
  assert.equal(current().phase, 'error')
  assert.match(current().message, /3D 渲染/)
  await select('slow')
  await select('D')
  assert.equal(current().phase, 'empty')
  assert.equal(calls.at(-1)[0], '/api/workbench/maps/D/cloud')
  late.resolve(new Response(new Float32Array([1, 2, 3])))
  await tick()
  assert.equal(frames.length, 4)
  await select('E')
  assert.equal(calls.at(-1)[0], '/api/workbench/maps/E/cloud')
  assert.equal(current().phase, 'error')
  await select('F')
  assert.equal(calls.at(-1)[0], '/api/map/point-cloud/F')
  assert.match(current().message, /读取失败/)
  await select('')
  assert.equal(current().phase, 'idle')
  assert.ok(calls.every(([, method]) => method === 'GET'))
})
