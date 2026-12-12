import { createRequire } from 'node:module'
import { createRenderer } from 'vue'
import vue from '@vitejs/plugin-vue'
import { build } from 'vite'

async function loadApp(env = {}, components = {}) {
  const result = await build({
    configFile: false, envFile: false, logLevel: 'error',
    define: Object.fromEntries(Object.entries(env).map(([key, value]) => ['import.meta.env.' + key, JSON.stringify(value)])),
    plugins: [
      { name: 'omit-gpu', enforce: 'pre', load(id) {
        const file = id.split('/').pop()
        if (Object.hasOwn(components, file)) return components[file]
        if (/\/(WorkbenchLiveScene|PointCloudStage|WorkbenchSceneOverlays|OccupancyStage|PointCloudPreview)\.vue$/.test(id)) {
          return '<template><div /></template>'
        }
      } },
      vue(),
    ],
    build: {
      lib: { entry: 'src/workbench/WorkbenchApp.vue', formats: ['cjs'] },
      write: false, minify: false, rollupOptions: {
        external: ['vue', 'lucide-vue-next', /^three/],
        output: { inlineDynamicImports: true },
      },
    },
  })
  const code = result[0].output.find(chunk => chunk.type === 'chunk').code
  const mod = { exports: {} }
  new Function('module', 'exports', 'require', code)(mod, mod.exports, createRequire(import.meta.url))
  return mod.exports.default || mod.exports
}

function host(tag, text = '') {
  return Object.defineProperties(new EventTarget(), Object.getOwnPropertyDescriptors({
    tagName: tag.toUpperCase(), text, children: [], props: {}, style: {}, dataset: {},
    scrollIntoView() {}, focus() {}, querySelector() { return null }, setAttribute() {},
    get options() { return this.children }, get value() { return this.props.value }, set value(v) { this.props.value = v },
  }))
}
function remove(node) {
  if (!node.parent) return
  node.parent.children.splice(node.parent.children.indexOf(node), 1)
  node.parent = null
}
function insert(node, parent, anchor) {
  remove(node)
  node.parent = parent
  parent.children.splice(anchor ? parent.children.indexOf(anchor) : parent.children.length, 0, node)
}
const renderer = createRenderer({
  createElement: tag => host(tag), createText: text => host('text', text), createComment: () => host('#'),
  patchProp(node, key, _, value) { node.props[key] = value },
  setText(node, value) { node.text = value },
  setElementText(node, value) { node.children = []; node.text = value },
  parentNode: node => node.parent,
  nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] || null,
  setScopeId() {}, remove, insert,
  insertStaticContent(text, parent, anchor) {
    const node = host('static', text.replace(/<[^>]*>/g, ''))
    insert(node, parent, anchor)
    return [node, node]
  },
})
function flatten(node) {
  return node.style.display === 'none' ? [] : [node, ...node.children.flatMap(flatten)]
}
const content = node => flatten(node).map(item => item.text).join('').trim()
function memoryStorage() {
  const data = new Map()
  return { setItem: (key, v) => data.set(key, String(v)), getItem: key => data.get(key) ?? null, removeItem: key => data.delete(key) }
}


export { host, loadApp, renderer, flatten, content, memoryStorage }
