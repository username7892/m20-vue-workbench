import {
  BufferAttribute, BufferGeometry, CanvasTexture, CircleGeometry, Color, DoubleSide, FogExp2, Group, InstancedMesh,
  Line, LineBasicMaterial, LineDashedMaterial, LineSegments, MathUtils, Matrix4, Mesh, MeshBasicMaterial,
  NearestFilter, OrthographicCamera, Plane, PlaneGeometry, Points, PointsMaterial, Raycaster, RingGeometry,
  Scene, Shape, ShapeGeometry, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { generateScene, mapToWorld, simulateScan, worldToMap } from './generateScene.js'
import { mapAppearance, pointCloudColorStops } from './mapAppearance.js'
import { archivedCells, archivedRasterCanvas } from './archivedRaster.js'
import { simulatedRasterCanvas } from './rasterCanvas.js'

const defaults = { grid: true, plan: false, rasterFloor: false, scan: false, cloud: true, route: true, robot: true }

function dispose(object) {
  if (!object) return
  object.traverse(child => {
    child.geometry?.dispose()
    const materials = Array.isArray(child.material) ? child.material : [child.material]
    for (const material of materials) {
      material?.map?.dispose()
      material?.dispose()
    }
  })
  object.removeFromParent()
}

function coloredMaterial(Material, palette, role, options = {}) {
  const material = new Material({ ...options, color: palette[role] })
  material.userData.appearanceRole = role
  return material
}

function lines(positions, palette, role, opacity) {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  const material = coloredMaterial(LineBasicMaterial, palette, role, { transparent: opacity < 1, opacity })
  return new LineSegments(geometry, material)
}

function metricGrid(map, palette) {
  const longSide = Math.max(map.width, map.height)
  const scale = 10 ** Math.floor(Math.log10(Math.max(1, longSide / 14)))
  const normalized = longSide / (14 * scale)
  const interval = (normalized > 5 ? 10 : normalized > 2 ? 5 : normalized > 1 ? 2 : 1) * scale
  const major = []
  const minor = []
  const margin = interval * 5
  for (let index = Math.ceil(-margin / interval); index <= (map.width + margin) / interval; index++) {
    const x = index * interval
    const group = index % 5 ? minor : major
    group.push(x, -.1, margin, x, -.1, -map.height - margin)
  }
  for (let index = Math.ceil(-margin / interval); index <= (map.height + margin) / interval; index++) {
    const y = index * interval
    const group = index % 5 ? minor : major
    group.push(-margin, -.1, -y, map.width + margin, -.1, -y)
  }
  const root = new Group()
  root.add(lines(minor, palette, 'gridMinor', .34), lines(major, palette, 'gridMajor', .48))
  return root
}

function outlinePlan(structures, palette) {
  const positions = []
  for (const { x, y, w, h } of structures) {
    const right = x + w
    const rear = y + h
    positions.push(
      x, .035, -y, right, .035, -y, right, .035, -y, right, .035, -rear,
      right, .035, -rear, x, .035, -rear, x, .035, -rear, x, .035, -y,
    )
  }
  return lines(positions, palette, 'plan', .54)
}

function rasterPlane(map, raster, opacity) {
  if (!raster) return null
  const texture = new CanvasTexture(raster)
  texture.colorSpace = SRGBColorSpace
  texture.minFilter = NearestFilter
  texture.magFilter = NearestFilter
  texture.generateMipmaps = false
  const geometry = new PlaneGeometry(map.width, map.height).rotateX(-Math.PI / 2)
  const material = new MeshBasicMaterial({
    map: texture, side: DoubleSide, depthWrite: false, transparent: true, opacity,
  })
  const plane = new Mesh(geometry, material)
  plane.position.set(map.width / 2, -.075, -map.height / 2)
  plane.renderOrder = -1
  return plane
}

function archivedViewBounds(map, positions) {
  const lower = [0, 0, -map.height]
  const upper = [map.width, 0, 0]
  const step = Math.max(1, Math.floor(positions.length / 18000)) * 3
  for (let axis = 0; axis < 3; axis++) {
    const sample = []
    for (let index = axis; index < positions.length; index += step) sample.push(positions[index])
    if (!sample.length) continue
    sample.sort((a, b) => a - b)
    const last = sample.length - 1
    lower[axis] = Math.min(lower[axis], sample[Math.floor(last * .005)])
    upper[axis] = Math.max(upper[axis], sample[Math.ceil(last * .995)])
  }
  const center = new Vector3(...lower).lerp(new Vector3(...upper), .5)
  const size = new Vector3(...upper).sub(new Vector3(...lower))
  return { center, size }
}

function numericExtents(points, simulatedTop) {
  if (simulatedTop) return { low: 0, high: simulatedTop }
  const sample = []
  const step = Math.max(1, Math.floor(points.length / 15000)) * 3
  for (let offset = 2; offset < points.length; offset += step) {
    if (Number.isFinite(points[offset])) sample.push(points[offset])
  }
  sample.sort((a, b) => a - b)
  const low = sample[Math.floor((sample.length - 1) * .035)] ?? 0
  const high = Math.max(low + .1, sample[Math.floor((sample.length - 1) * .975)] ?? 1)
  return { low, high }
}

function tintPoints(points, palette, isLight, style) {
  const { geometry, userData } = points
  const { low, high, minimum, maximum, strength } = userData.tint
  const positions = geometry.attributes.position.array
  const colors = geometry.attributes.color
  const poseDemo = style === 'pose-demo'
  const stops = pointCloudColorStops(isLight ? 'light' : 'dark', style)
  const [floor, middle, upper] = stops.map(value => new Color(value))
  const backdrop = new Color(palette.background)
  const tinted = new Color()
  const base = poseDemo ? minimum : low
  const range = poseDemo ? Math.max(.1, maximum - minimum) : high - low
  const midpoint = poseDemo ? .5 : .55
  for (let index = 0; index < positions.length; index += 3) {
    const normalized = MathUtils.clamp((positions[index + 1] - base) / range, 0, 1)
    if (normalized < midpoint) tinted.copy(floor).lerp(middle, normalized / midpoint)
    else tinted.copy(middle).lerp(upper, (normalized - midpoint) / (1 - midpoint))
    if (!poseDemo) {
      const intensity = strength?.[index / 3] ?? .94
      if (isLight) tinted.lerp(backdrop, 1 - intensity)
      else tinted.multiplyScalar(intensity)
    }
    tinted.toArray(colors.array, index)
  }
  colors.needsUpdate = true
}

function pointMesh(map, source, live) {
  const values = live ?? source.positions
  const { low, high } = numericExtents(values, live ? 0 : source.top)
  const positions = new Float32Array(values.length)
  const strength = live ? null : source.variation
  let minimum = Infinity
  let maximum = -Infinity
  let size = 0
  for (let index = 0; index + 2 < values.length; index += 3) {
    const x = values[index]
    const y = values[index + 1]
    const z = values[index + 2]
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue
    const local = live ? worldToMap(map, x, y) : { x, y }
    positions[size] = local.x
    positions[size + 1] = z
    positions[size + 2] = -local.y
    minimum = Math.min(minimum, z)
    maximum = Math.max(maximum, z)
    size += 3
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions.subarray(0, size), 3))
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(size), 3))
  const material = new PointsMaterial({ size: 1.4, vertexColors: true, sizeAttenuation: false })
  const points = new Points(geometry, material)
  points.userData.tint = { low, high, minimum, maximum, strength }
  return { points, count: size / 3 }
}

function routeGroup(map, route, palette) {
  const result = new Group()
  const coordinates = (route ?? []).filter(point => Number.isFinite(point.x) && Number.isFinite(point.y))
    .map(point => worldToMap(map, point.x, point.y))
  if (!coordinates.length) return result
  const size = Math.max(.18, Math.max(map.width, map.height) / 255)
  if (coordinates.length > 1) {
    const positions = coordinates.map(point => new Vector3(point.x, .28, -point.y))
    const geometry = new BufferGeometry().setFromPoints(positions)
    const material = coloredMaterial(LineDashedMaterial, palette, 'route', { dashSize: size * 3, gapSize: size * 1.8 })
    const path = new Line(geometry, material)
    path.computeLineDistances()
    result.add(path)
  }
  const ring = new RingGeometry(size * .6, size, 22).rotateX(-Math.PI / 2)
  const material = coloredMaterial(MeshBasicMaterial, palette, 'route', { side: DoubleSide })
  const nodes = new InstancedMesh(ring, material, coordinates.length)
  const matrix = new Matrix4()
  coordinates.forEach((value, index) => nodes.setMatrixAt(index, matrix.makeTranslation(value.x, .3, -value.y)))
  result.add(nodes)
  return result
}

function compassMark(palette, role) {
  const marker = new Group()
  const ring = new RingGeometry(.57, .7, 36).rotateX(-Math.PI / 2)
  marker.add(new Mesh(ring, coloredMaterial(MeshBasicMaterial, palette, role, { side: DoubleSide })))
  const disc = new CircleGeometry(.56, 36).rotateX(-Math.PI / 2)
  const surface = coloredMaterial(MeshBasicMaterial, palette, 'markerFill', { transparent: true, opacity: .88, side: DoubleSide })
  marker.add(new Mesh(disc, surface))
  const arrow = new Shape()
  arrow.moveTo(.96, 0)
  arrow.lineTo(-.31, .35)
  arrow.lineTo(-.15, 0)
  arrow.lineTo(-.31, -.35)
  arrow.closePath()
  const model = new Mesh(
    new ShapeGeometry(arrow).rotateX(-Math.PI / 2),
    coloredMaterial(MeshBasicMaterial, palette, role, { side: DoubleSide }),
  )
  model.position.y = .03
  marker.add(model)
  return marker
}

function scanGroup(map, structures, pose, palette) {
  const result = new Group()
  if (!pose || !structures.length) return result
  const { origin, rays } = simulateScan(map, structures, pose)
  const positions = []
  const hits = []
  for (const { x, y, hit } of rays) {
    positions.push(origin.x, .08, -origin.y, x, .08, -y)
    if (hit) hits.push(x, .11, -y)
  }
  result.add(lines(positions, palette, 'scanLine', .17))
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(hits), 3))
  const material = coloredMaterial(PointsMaterial, palette, 'scanHit', { size: 2.5, sizeAttenuation: false })
  result.add(new Points(geometry, material))
  return result
}

export function createPointCloudRenderer(container, callbacks) {
  let theme = mapAppearance('dark')
  let palette = theme.cloud
  let isLight = false
  let cloudStyle = 'current'
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
  renderer.setClearColor(palette.background)
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65))
  renderer.domElement.setAttribute('aria-label', '三维点云和巡检地图')
  container.append(renderer.domElement)

  const scene = new Scene()
  const camera = new OrthographicCamera(-20, 20, 20, -20, .1, 1800)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.screenSpacePanning = true
  controls.enableDamping = true
  controls.dampingFactor = .08
  controls.minZoom = .45
  controls.maxZoom = 30
  controls.maxPolarAngle = Math.PI * .498
  controls.zoomToCursor = true

  const controller = new AbortController()
  const eventOptions = { signal: controller.signal }
  const floor = new Plane(new Vector3(0, 1, 0), 0)
  const mouse = new Vector2()
  const ray = new Raycaster()
  const location = new Vector3()
  const robot = compassMark(palette, 'robot')
  const target = compassMark(palette, 'draft')
  robot.visible = target.visible = false
  scene.add(robot, target)

  let map
  let mapSignature
  let generated
  let live = null
  let rawRaster = null
  let archiveGrid = null
  let archiveBounds = null
  let route = []
  let pose = null
  let grid
  let plan
  let path
  let points
  let scan
  let options = defaults
  let picking = false
  let following = false
  let frameJob = 0
  let renderPending = false
  let graphicsAvailable = true
  let pointerEvent = null
  let cursorDirty = false
  let lastCursor = null
  let press = null
  let halfWidth = 20
  let halfHeight = 20
  let topView = false
  let orbitMoved = false

  function requestFrame() {
    if (!graphicsAvailable || frameJob) return
    frameJob = requestAnimationFrame(paintFrame)
  }

  function draw() {
    renderPending = true
    requestFrame()
  }

  function paintFrame() {
    const render = renderPending
    if (render) {
      // OrbitControls can raise a change event here. Hold the RAF slot until the frame is done.
      renderPending = controls.update()
      renderer.render(scene, camera)
    }
    if (cursorDirty || (render && pointerEvent)) {
      cursorDirty = false
      const result = pointerEvent ? pointerOnMap(pointerEvent) : null
      const cursor = result?.within ? result.world : null
      if (cursor?.x !== lastCursor?.x || cursor?.y !== lastCursor?.y) {
        lastCursor = cursor
        callbacks.cursor(cursor)
      }
    }
    frameJob = 0
    if (renderPending || cursorDirty) requestFrame()
  }

  function clearMomentum() {
    const enabled = controls.enableDamping
    controls.enableDamping = false
    controls.update()
    controls.enableDamping = enabled
  }

  function resize() {
    const { width, height } = container.getBoundingClientRect()
    if (width < 1 || height < 1) return
    renderer.setSize(width, height, false)
    const aspect = width / height
    const vertical = Math.max(halfHeight, halfWidth / aspect) * 1.16
    camera.top = vertical
    camera.bottom = -vertical
    camera.left = -vertical * aspect
    camera.right = vertical * aspect
    camera.updateProjectionMatrix()
    draw()
  }

  function look(topDown) {
    if (!map) return
    clearMomentum()
    topView = topDown
    orbitMoved = false
    const mapExtent = Math.max(map.width, map.height)
    const size = archiveBounds?.size ?? new Vector3(map.width, generated?.top ?? Math.max(1, mapExtent * .07), map.height)
    const extent = Math.max(size.x, size.y, size.z)
    const center = archiveBounds?.center.clone() ?? new Vector3(map.width / 2, 1.4, -map.height / 2)
    if (topDown) center.y = 0
    controls.target.copy(center)
    camera.position.copy(center)
    if (topDown) camera.position.add(new Vector3(0, extent * 1.5, extent * .00001))
    else camera.position.add(new Vector3(extent * .39, extent * .69, extent * .82))
    camera.zoom = 1
    camera.far = Math.max(1800, extent * 8)
    controls.update()
    camera.updateMatrixWorld()
    const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0)
    const upward = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1)
    const projected = axis => Math.abs(axis.x) * size.x + Math.abs(axis.y) * size.y + Math.abs(axis.z) * size.z
    halfWidth = Math.max(2, projected(right) / 2)
    halfHeight = Math.max(2, projected(upward) / 2)
    resize()
  }

  function updateScan() {
    dispose(scan)
    scan = map && !map.archived && options.scan ? scanGroup(map, live ? [] : generated?.structures ?? [], pose, palette) : null
    if (scan) scene.add(scan)
  }

  function updatePlan() {
    dispose(plan)
    plan = null
    if (map?.archived) {
      const raster = archivedRasterCanvas(archiveGrid, theme.plan, options.clean, options.rasterFloor)
      plan = rasterPlane(map, raster, options.rasterFloor ? .62 : .8)
    } else if (generated) {
      plan = options.rasterFloor
        ? rasterPlane(map, simulatedRasterCanvas(map, generated.structures, theme.plan, options.clean), .62)
        : outlinePlan(generated.structures, palette)
    }
    if (plan) {
      plan.visible = options.plan
      scene.add(plan)
    }
  }

  function setMarker(marker, value) {
    if (!value || !map) return
    const local = worldToMap(map, value.x, value.y)
    marker.rotation.y = (value.yaw ?? 0) - (map.originYaw ?? 0)
    marker.position.set(local.x, .42, -local.y)
    marker.scale.setScalar(Math.max(.7, Math.min(3, Math.max(map.width, map.height) / 62)))
  }

  function followNow() {
    if (!map || !pose) return
    const local = worldToMap(map, pose.x, pose.y)
    const next = new Vector3(local.x, controls.target.y, -local.y)
    const delta = next.clone().sub(controls.target)
    controls.target.copy(next)
    camera.position.add(delta)
  }

  function setFollowing(value) {
    if (following === value) return
    following = value
    callbacks.following?.(value)
  }

  function setRoute(value) {
    route = value
    dispose(path)
    path = map ? routeGroup(map, route, palette) : null
    if (path) {
      path.visible = options.route
      scene.add(path)
    }
    draw()
  }

  function setPose(value) {
    pose = value
    robot.visible = Boolean(value) && options.robot
    if (value) setMarker(robot, value)
    else setFollowing(false)
    if (following) followNow()
    updateScan()
    draw()
  }

  function setLayers(value) {
    const previous = options
    options = { ...defaults, ...value }
    if (grid) grid.visible = options.grid
    if (plan) plan.visible = options.plan
    if (path) path.visible = options.route
    if (points) points.visible = options.cloud
    robot.visible = Boolean(pose) && options.robot
    if (previous.scan !== options.scan) updateScan()
    if (previous.rasterFloor !== options.rasterFloor
      || ((map?.archived || options.rasterFloor) && previous.clean !== options.clean)) updatePlan()
    draw()
  }

  function setAppearance(value) {
    const next = mapAppearance(value)
    if (theme === next) return
    theme = next
    palette = theme.cloud
    isLight = value === 'light'
    renderer.setClearColor(palette.background)
    scene.fog?.color.set(palette.background)
    scene.traverse(({ material }) => {
      const role = material?.userData?.appearanceRole
      if (role) material.color.set(palette[role])
    })
    if (points) tintPoints(points, palette, isLight, cloudStyle)
    if (map?.archived || options.rasterFloor) updatePlan()
    draw()
  }

  function setCloudStyle(value) {
    const next = value === 'pose-demo' ? 'pose-demo' : 'current'
    if (cloudStyle === next) return
    cloudStyle = next
    if (points) tintPoints(points, palette, isLight, cloudStyle)
    draw()
  }

  function setMap(value, cloud, raster) {
    const signature = value && JSON.stringify([
      value.id, value.seed, value.archived, value.width, value.height, value.originX, value.originY, value.originYaw,
      value.widthCells, value.heightCells, value.negate, value.freeThresh, value.occupiedThresh,
    ])
    const changed = mapSignature !== signature
    map = value
    mapSignature = signature
    const oldCloud = live
    const cloudChanged = oldCloud !== (cloud ?? null)
    const rasterChanged = rawRaster !== (raster ?? null)
    live = cloud ?? null
    rawRaster = raster ?? null
    if (!map) {
      dispose(points)
      dispose(plan)
      dispose(grid)
      dispose(path)
      points = plan = grid = path = null
      generated = null
      archiveGrid = archiveBounds = null
      robot.visible = false
      target.visible = false
      press = null
      updateScan()
      callbacks.count(0)
      draw()
      return
    }
    if (changed) {
      dispose(grid)
      grid = metricGrid(map, palette)
      scene.add(grid)
      const extent = Math.max(map.width, map.height)
      scene.fog = new FogExp2(palette.background, .19 / extent)
      target.visible = false
      press = null
      generated = null
    }
    if (changed || (cloudChanged && !map.archived)) generated = !map.archived && !live ? generateScene(map) : null
    if (changed || rasterChanged) archiveGrid = map.archived ? archivedCells(map, rawRaster) : null
    if (changed || rasterChanged || (!map.archived && cloudChanged)) updatePlan()
    if (changed || cloudChanged) {
      dispose(points)
      const layer = generated || live ? pointMesh(map, generated, live) : null
      points = layer?.points ?? null
      archiveBounds = map.archived && points ? archivedViewBounds(map, points.geometry.attributes.position.array) : null
      if (points) {
        tintPoints(points, palette, isLight, cloudStyle)
        scene.add(points)
      }
      callbacks.count(layer?.count ?? 0)
    }
    setLayers(options)
    if (changed) {
      setRoute(route)
      setPose(pose)
      look(picking)
    } else {
      updateScan()
      if (map.archived && !oldCloud && live && !orbitMoved) look(topView || picking)
    }
    draw()
  }

  function pointerOnMap(event) {
    if (!map) return null
    const bounds = renderer.domElement.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return null
    const x = event.clientX - bounds.left
    const y = event.clientY - bounds.top
    mouse.set((x / bounds.width) * 2 - 1, 1 - (y / bounds.height) * 2)
    camera.updateMatrixWorld()
    ray.setFromCamera(mouse, camera)
    if (!ray.ray.intersectPlane(floor, location)) return null
    const localY = -location.z
    return {
      screen: { x, y },
      world: mapToWorld(map, location.x, localY),
      within: location.x >= 0 && location.x <= map.width && localY >= 0 && localY <= map.height,
    }
  }

  function updateCursor(event) {
    pointerEvent = event
    cursorDirty = true
    requestFrame()
  }

  function updateDrag(event) {
    updateCursor(event)
    if (!press || press.id !== event.pointerId) return
    const result = pointerOnMap(event)
    if (!result) return
    if (Math.hypot(result.screen.x - press.start.x, result.screen.y - press.start.y) > 4) {
      press.pose.yaw = Math.atan2(result.world.y - press.pose.y, result.world.x - press.pose.x)
    }
    setMarker(target, press.pose)
    draw()
  }

  const canvas = renderer.domElement
  canvas.addEventListener('pointerdown', event => {
    if (!picking || event.button !== 0 || press) return
    const result = pointerOnMap(event)
    if (!result?.within) return
    press = { id: event.pointerId, start: result.screen, pose: { ...result.world, yaw: pose?.yaw ?? 0 } }
    canvas.setPointerCapture(event.pointerId)
    setMarker(target, press.pose)
    target.visible = true
    draw()
  }, eventOptions)
  canvas.addEventListener('pointermove', updateDrag, eventOptions)
  canvas.addEventListener('pointerleave', () => updateCursor(null), eventOptions)
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(name, event => {
      if (!press || press.id !== event.pointerId) return
      if (name === 'pointerup') {
        updateDrag(event)
        callbacks.picked(press.pose)
      }
      press = null
      target.visible = false
      draw()
    }, eventOptions)
  }
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault()
    graphicsAvailable = false
    cancelAnimationFrame(frameJob)
    frameJob = 0
  }, eventOptions)
  canvas.addEventListener('webglcontextrestored', () => {
    graphicsAvailable = true
    draw()
  }, eventOptions)

  controls.addEventListener('change', draw)
  controls.addEventListener('start', () => {
    orbitMoved = true
    draw()
  })
  controls.addEventListener('end', draw)
  const observer = new ResizeObserver(resize)
  observer.observe(container)
  resize()

  return {
    setMap, setLayers, setAppearance, setCloudStyle, setPose, setRoute,
    setPicking(value) {
      picking = value
      controls.enableRotate = !value
      controls.enableDamping = !value
      press = null
      target.visible = false
      if (value) {
        setFollowing(false)
        look(true)
      }
      draw()
    },
    reset() { setFollowing(false); look(picking) },
    top() { setFollowing(false); look(true) },
    follow() {
      setFollowing(!following && Boolean(pose) && !picking)
      if (following) {
        const position = camera.position.clone()
        const center = controls.target.clone()
        clearMomentum()
        camera.position.copy(position)
        controls.target.copy(center)
        followNow()
      }
      draw()
      return following
    },
    dispose() {
      graphicsAvailable = false
      controller.abort()
      cancelAnimationFrame(frameJob)
      observer.disconnect()
      controls.dispose()
      for (const child of [...scene.children]) dispose(child)
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
