import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, GridHelper, OrthographicCamera,
  Points, PointsMaterial, Scene, Sphere, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

const palette = ['#477be0', '#56d5e5', '#a4efc6', '#ffe191'].map(value => new Color(value))
const heightText = (value: number) => value.toLocaleString('zh-CN', { maximumFractionDigits: 1 })

export function createPointCloudView(slot: HTMLElement, xyz: Float32Array, pointSize: number,
  { onFirstFrame, onError }: { onFirstFrame: () => void; onError: () => void }) {
  const bounds = new BufferGeometry()
  const heights = new Float32Array(xyz.length / 3)
  // PCD is Z-up. Three uses Y-up and the incoming meters are retained.
  for (let index = 0; index < xyz.length; index += 3) {
    const north = xyz[index + 1]
    xyz[index + 1] = heights[index / 3] = xyz[index + 2]
    xyz[index + 2] = -north
  }
  heights.sort()
  const low = heights[Math.floor((heights.length - 1) * .02)]
  const high = heights[Math.floor((heights.length - 1) * .98)]
  bounds.setAttribute('position', new BufferAttribute(xyz, 3))
  bounds.computeBoundingBox()
  const originalBox = bounds.boundingBox!
  const center = originalBox.getCenter(new Vector3())
  const radius = Math.max(originalBox.getBoundingSphere(new Sphere()).radius, .5)
  const horizontal = Math.max(originalBox.max.x - originalBox.min.x, originalBox.max.z - originalBox.min.z, 1)

  const colors = new Float32Array(xyz.length)
  const color = new Color()
  for (let index = 0; index < xyz.length; index += 3) {
    const height = high > low ? Math.min(1, Math.max(0, (xyz[index + 1] - low) / (high - low))) : .5
    const position = height * (palette.length - 1)
    const stop = Math.min(palette.length - 2, Math.floor(position))
    color.copy(palette[stop]).lerp(palette[stop + 1], position - stop).toArray(colors, index)
  }
  bounds.setAttribute('color', new BufferAttribute(colors, 3))
  bounds.translate(-center.x, -center.y, -center.z)
  const box = bounds.boundingBox!
  const sprite = document.createElement('canvas')
  sprite.width = sprite.height = 32
  const ink = sprite.getContext('2d')!
  const disc = ink.createRadialGradient(16, 16, 8, 16, 16, 16)
  disc.addColorStop(0, '#fff')
  disc.addColorStop(1, '#fff0')
  ink.fillStyle = disc
  ink.fillRect(0, 0, 32, 32)
  const texture = new CanvasTexture(sprite)
  const material = new PointsMaterial({
    size: pointSize, map: texture, vertexColors: true, sizeAttenuation: false, alphaTest: .4,
  })
  const scene = new Scene()
  scene.add(new Points(bounds, material))
  const power = 10 ** Math.floor(Math.log10(horizontal / 10))
  const step = ([1, 2, 5, 10].find(value => value * power >= horizontal / 14) ?? 10) * power
  const divisions = Math.ceil(horizontal * 1.24 / step)
  const grid = new GridHelper(divisions * step, divisions, '#304a61', '#203246')
  grid.position.y = box.min.y - .005 * radius
  scene.add(grid)

  const camera = new OrthographicCamera(-1, 1, 1, -1, .001, radius * 16)
  const renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.minZoom = .35
  controls.maxZoom = 24
  controls.listenToKeyEvents(renderer.domElement)
  let width = 1
  let height = 1
  let horizontalExtent = radius
  let verticalExtent = radius
  let frame = 0
  let drawn = false
  let disposed = false

  function draw() {
    if (disposed || frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (disposed || !slot.clientWidth || !slot.clientHeight) return
      try {
        renderer.render(scene, camera)
        if (renderer.getContext().isContextLost() || (!drawn && !renderer.info.render.points)) {
          throw new Error('点云未绘制')
        }
      } catch {
        onError()
        return
      }
      // A loaded model can still fail to render on the first animation frame.
      if (!drawn) {
        drawn = true
        onFirstFrame()
      }
    })
  }

  function fitFrustum() {
    const aspect = width / height
    const half = Math.max(verticalExtent, horizontalExtent / aspect, .25) * 1.12
    camera.left = -half * aspect
    camera.right = half * aspect
    camera.top = half
    camera.bottom = -half
    camera.updateProjectionMatrix()
    draw()
  }

  function frameView(top: boolean) {
    if (top) camera.position.set(0, 1, .00001)
    else camera.position.set(.65, .83, 1)
    camera.position.setLength(radius * 3)
    camera.zoom = 1
    controls.target.set(0, 0, 0)
    controls.update()
    camera.updateMatrixWorld()
    horizontalExtent = verticalExtent = 0
    const corner = new Vector3()
    for (const x of [box.min.x, box.max.x]) {
      for (const y of [box.min.y, box.max.y]) {
        for (const z of [box.min.z, box.max.z]) {
          corner.set(x, y, z).applyMatrix4(camera.matrixWorldInverse)
          horizontalExtent = Math.max(horizontalExtent, Math.abs(corner.x))
          verticalExtent = Math.max(verticalExtent, Math.abs(corner.y))
        }
      }
    }
    fitFrustum()
  }

  function resizeView() {
    if (disposed) return
    width = Math.max(slot.clientWidth, 1)
    height = Math.max(slot.clientHeight, 1)
    renderer.setSize(width, height, false)
    fitFrustum()
  }
  const resize = new ResizeObserver(resizeView)
  function dispose() {
    if (disposed) return
    disposed = true
    cancelAnimationFrame(frame)
    resize.disconnect()
    renderer.domElement.removeEventListener('webglcontextlost', onError)
    controls.removeEventListener('change', draw)
    controls.dispose()
    grid.geometry.dispose()
    grid.material.dispose()
    bounds.dispose()
    material.dispose()
    texture.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    renderer.domElement.remove()
  }
  try {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.domElement.setAttribute('aria-label', '可旋转的三维点云')
    renderer.domElement.tabIndex = 0
    slot.appendChild(renderer.domElement)
    controls.addEventListener('change', draw)
    renderer.domElement.addEventListener('webglcontextlost', onError)
    resize.observe(slot)
    resizeView()
    frameView(false)
  } catch (error) {
    dispose()
    throw error
  }

  return {
    heightRange: `${heightText(low)}–${heightText(high)} m`,
    gridStep: `${heightText(step)} m / 格`,
    frameView,
    setPointSize(size: number) { material.size = size; draw() },
    dispose,
  }
}
