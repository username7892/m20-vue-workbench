import {
  AmbientLight, BufferAttribute, BufferGeometry, CanvasTexture, Color, DirectionalLight, DoubleSide, DynamicDrawUsage, FogExp2, Group, InstancedMesh,
  Line, LineBasicMaterial, LineDashedMaterial, LineSegments, MathUtils, Matrix4, Mesh, MeshBasicMaterial,
  NearestFilter, OrthographicCamera, Plane, PlaneGeometry, Points, PointsMaterial, Raycaster, RingGeometry,
  Scene, Shape, ShapeGeometry, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { generateScene, mapToWorld, simulateScan, worldToMap } from './generateScene.js'
import { mapAppearance, pointCloudColorStops } from './mapAppearance.js'
import { archivedCells, archivedRasterCanvas } from './archivedRaster.js'
import { simulatedRasterCanvas } from './rasterCanvas.js'
import { createRobotDogModel } from './robotDogModel.js'
import { createInspectionRouteLabels } from '../../pose-demo/components/inspectionRouteLabels.js'
import { createPersonMarkers3D } from '../../pose-demo/components/personMarker3D.js'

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

function waypointDots(positions) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 32
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.beginPath()
  ctx.arc(16, 16, 14, 0, Math.PI * 2)
  ctx.fillStyle = '#172134'
  ctx.fill()
  ctx.strokeStyle = '#fff2d9'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(16, 16, 8, 0, Math.PI * 2)
  ctx.fillStyle = '#ffbd4b'
  ctx.fill()

  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  const geometry = new BufferGeometry().setFromPoints(positions)
  const dots = new Points(geometry, new PointsMaterial({
    map: texture, size: 14, sizeAttenuation: false, transparent: true,
    depthTest: false, depthWrite: false, fog: false, toneMapped: false,
  }))
  dots.renderOrder = 6
  return dots
}

function routeGroup(map, route, palette, emphasizeRoute) {
  const result = new Group()
  const coordinates = (route ?? []).flatMap((point, index) => {
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return []
    const { x, y } = worldToMap(map, point.x, point.y)
    return [{ x, y, index, number: point.routeIndex ?? index + 1, visited: point.visited }]
  })
  if (!coordinates.length) return result
  const elevation = emphasizeRoute ? .3 : .28
  const positions = coordinates.map(point => new Vector3(point.x, elevation, -point.y))
  const size = Math.max(.18, Math.max(map.width, map.height) / 255)
  if (coordinates.some(point => typeof point.visited === 'boolean')) {
    for (const visited of [true, false]) {
      const role = visited ? 'routeVisited' : 'route'
      const order = visited ? 5 : 6
      const options = { transparent: true, depthTest: false, depthWrite: false, fog: false }
      const edges = []
      const sites = []
      coordinates.forEach((point, index) => {
        if (point.visited !== visited) return
        sites.push(positions[index])
        if (index > 0 && point.index === coordinates[index - 1].index + 1) edges.push(positions[index - 1], positions[index])
      })
      if (edges.length) {
        const material = visited ? coloredMaterial(LineBasicMaterial, palette, role, options)
          : coloredMaterial(LineDashedMaterial, palette, role, { ...options, dashSize: size * 3, gapSize: size * 1.8 })
        const path = new LineSegments(new BufferGeometry().setFromPoints(edges), material)
        path.computeLineDistances()
        path.renderOrder = order
        result.add(path)
      }
      if (sites.length) {
        const scale = visited ? 1.35 : 1
        const ring = new RingGeometry(size * .6 * scale, size * scale, 22).rotateX(-Math.PI / 2)
        const material = coloredMaterial(MeshBasicMaterial, palette, role, { ...options, side: DoubleSide })
        const nodes = new InstancedMesh(ring, material, sites.length)
        const matrix = new Matrix4()
        sites.forEach(({ x, y, z }, index) => nodes.setMatrixAt(index, matrix.makeTranslation(x, y, z)))
        nodes.renderOrder = order + 2
        result.add(nodes)
      }
    }
    return result
  }
  if (coordinates.length > 1) {
    const geometry = new BufferGeometry().setFromPoints(positions)
    const material = coloredMaterial(LineDashedMaterial, palette, 'route', { dashSize: size * 3, gapSize: size * 1.8 })
    const path = new Line(geometry, material)
    if (emphasizeRoute) {
      material.transparent = true
      material.depthTest = false
      material.depthWrite = false
      material.fog = false
      path.renderOrder = 5
    }
    path.computeLineDistances()
    result.add(path)
  }
  if (emphasizeRoute) {
    const sites = new Map()
    coordinates.forEach(({ x, y, number }, index) => {
      const key = `${x},${y}`
      const site = sites.get(key) ?? { position: positions[index], entries: [], visited: false }
      site.entries.push({ number, visited: false })
      sites.set(key, site)
    })
    const labels = createInspectionRouteLabels(result, size * 1.5)
    labels.update(sites)
    result.userData.layoutLabels = labels.layout
    const dots = waypointDots(positions)
    if (dots) result.add(dots)
    return result
  }
  const ring = new RingGeometry(size * .6, size, 22).rotateX(-Math.PI / 2)
  const material = coloredMaterial(MeshBasicMaterial, palette, 'route', { side: DoubleSide })
  const nodes = new InstancedMesh(ring, material, coordinates.length)
  const matrix = new Matrix4()
  coordinates.forEach((value, index) => nodes.setMatrixAt(index, matrix.makeTranslation(value.x, .3, -value.y)))
  result.add(nodes)
  return result
}

function draftCompassMark() {
  const marker = new Group()
  const arrow = new Shape()
  arrow.moveTo(47, 0)
  arrow.lineTo(28, 13)
  arrow.lineTo(28, 5)
  arrow.lineTo(3, 5)
  arrow.lineTo(3, -5)
  arrow.lineTo(28, -5)
  arrow.lineTo(28, -13)
  arrow.closePath()
  const geometry = new ShapeGeometry(arrow).rotateX(-Math.PI / 2)
  const border = new MeshBasicMaterial({ color: '#071522', side: DoubleSide, depthTest: false, depthWrite: false, transparent: true, fog: false })
  const fill = border.clone()
  fill.color.set('#74dbef')
  const highlight = border.clone()
  highlight.color.set('#effbff')

  const outline = new Mesh(geometry.clone(), border)
  outline.scale.set(1.11, 1, 1.26)
  outline.position.x = -1
  const edge = new Mesh(geometry.clone(), highlight)
  edge.scale.set(1.04, 1, 1.11)
  const shaft = new Mesh(geometry, fill)
  const anchor = new Mesh(new RingGeometry(4, 8.5, 28).rotateX(-Math.PI / 2), border.clone())
  const anchorRing = new Mesh(new RingGeometry(5, 7, 28).rotateX(-Math.PI / 2), highlight.clone())
  for (const [index, part] of [outline, edge, shaft, anchor, anchorRing].entries()) {
    part.renderOrder = 11 + index
    marker.add(part)
  }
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

export function createPointCloudRenderer(container, callbacks, { emphasizeRoute = false } = {}) {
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
  const robotScene = new Scene()
  const robot = new Group()
  const dog = createRobotDogModel({ accent: palette.robot })
  dog.rotation.x = -Math.PI / 2
  robot.add(dog)
  const keyLight = new DirectionalLight(0xffffff, 2.1)
  keyLight.position.set(-4, 8, 5)
  robotScene.add(robot, new AmbientLight(0xffffff, 1.5), keyLight)
  const target = draftCompassMark()
  robot.visible = target.visible = false
  scene.add(target)

  let map
  let mapSignature
  let generated
  let live = null
  let rawRaster = null
  let archiveGrid = null
  let archiveBounds = null
  let route = []
  let people = []
  let personMarkers
  let pose = null
  let grid
  let plan
  let path
  let points
  let scan
  let scanOverlay
  let scanPointSize = 4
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
  let pickedPose = null
  let draftPose
  let halfWidth = 20
  let halfHeight = 20
  let topView = false
  let topDrag = null
  let orbitMoved = false
  let viewportWidth = 0
  let viewportHeight = 0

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
      renderPending = !topView && !picking && controls.update()
      path?.userData.layoutLabels?.(camera, viewportWidth, viewportHeight)
      personMarkers?.fitToViewport(camera, viewportWidth, viewportHeight, undefined, personObstacles)
      if (target.visible && viewportWidth > 0) target.scale.setScalar((camera.right - camera.left) / (camera.zoom * viewportWidth))
      renderer.render(scene, camera)
      if (robot.visible && viewportWidth > 0) {
        robot.scale.setScalar(Math.max(1, 46 * (camera.right - camera.left) / (camera.zoom * viewportWidth)))
        // Draw the dog above the cloud while keeping depth between its own parts.
        renderer.autoClear = false
        renderer.clearDepth()
        renderer.render(robotScene, camera)
        renderer.autoClear = true
      }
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
    viewportWidth = width
    viewportHeight = height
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
    if (!topView && !picking) clearMomentum()
    setTopView(topDown)
    topDrag = null
    orbitMoved = false
    const mapExtent = Math.max(map.width, map.height)
    const size = archiveBounds?.size ?? new Vector3(map.width, generated?.top ?? Math.max(1, mapExtent * .07), map.height)
    const extent = Math.max(size.x, size.y, size.z)
    const center = archiveBounds?.center.clone() ?? new Vector3(map.width / 2, 1.4, -map.height / 2)
    if (topDown) center.y = 0
    controls.target.copy(center)
    camera.position.copy(center)
    if (topDown) camera.position.y += extent * 1.5
    else camera.position.add(new Vector3(extent * .39, extent * .69, extent * .82))
    camera.zoom = 1
    camera.far = Math.max(1800, extent * 8)
    if (topDown) {
      camera.up.set(0, 0, -1)
      camera.lookAt(center)
    } else {
      camera.up.set(0, 1, 0)
      controls.update()
    }
    camera.updateMatrixWorld()
    const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0)
    const upward = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1)
    const projected = axis => Math.abs(axis.x) * size.x + Math.abs(axis.y) * size.y + Math.abs(axis.z) * size.z
    halfWidth = Math.max(2, projected(right) / 2)
    halfHeight = Math.max(2, projected(upward) / 2)
    resize()
  }

  function setTopView(value) {
    if (topView === value) return
    topView = value
    callbacks.topView?.(value)
  }

  function exitTopViewForOrbit() {
    const distance = camera.position.distanceTo(controls.target)
    const offset = new Vector3().setFromSphericalCoords(distance, Math.PI / 7, controls.getAzimuthalAngle())
    camera.up.set(0, 1, 0)
    camera.position.copy(controls.target).add(offset)
    setTopView(false)
    controls.update()
    draw()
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
    // ROS axes (x, y, z) map to scene axes (x, z, -y).
    const heading = (value.yaw ?? 0) - (map.originYaw ?? 0)
    const spatial = Number.isFinite(value.z)
    marker.rotation.set(value.roll ?? 0, heading, -(value.pitch ?? 0), 'YZX')
    marker.position.set(local.x, spatial ? value.z : marker === robot ? 0 : .42, -local.y)
  }

  function updateMarkers() {
    const draft = picking ? press?.pose ?? pickedPose ?? draftPose : null
    target.visible = Boolean(draft)
    if (draft) setMarker(target, draft)
    robot.visible = Boolean(pose) && options.robot
  }

  function personObstacles() {
    if (!container.parentElement) return []
    const stage = container.getBoundingClientRect()
    return Array.from(container.parentElement.querySelectorAll('[data-scene-obstacle]')).flatMap(element => {
      const { left, top, right, bottom, width, height } = element.getBoundingClientRect()
      return width && height ? [{
        kind: element.dataset.sceneObstacle,
        left: left - stage.left, top: top - stage.top, right: right - stage.left, bottom: bottom - stage.top,
      }] : []
    })
  }

  function updatePeople() {
    if (map && people.length && !personMarkers) {
      personMarkers = createPersonMarkers3D()
      scene.add(personMarkers.group)
    }
    personMarkers?.update(map ? people.map(person => {
      const local = worldToMap(map, person.x, person.y)
      return { ...person, x: local.x, y: person.z ?? 0, z: -local.y }
    }) : [])
  }

  function setPeople(value) {
    people = value ?? []
    updatePeople()
    draw()
  }

  function setDraftPose(value) {
    draftPose = value
    if (value !== undefined) pickedPose = null
    updateMarkers()
    draw()
  }

  function followNow() {
    if (!map || !pose) return
    const local = worldToMap(map, pose.x, pose.y)
    const next = new Vector3(local.x, !topView && Number.isFinite(pose.z) ? pose.z : controls.target.y, -local.y)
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
    path = map ? routeGroup(map, route, palette, emphasizeRoute) : null
    if (path) {
      path.visible = options.route
      scene.add(path)
    }
    draw()
  }

  function setPose(value) {
    pose = value
    updateMarkers()
    if (value) setMarker(robot, value)
    else setFollowing(false)
    if (following) followNow()
    updateScan()
    draw()
  }

  function setScanPointSize(size) {
    const nextSize = Number.isFinite(size) ? MathUtils.clamp(size, 1, 10) : 4
    if (scanPointSize === nextSize) return
    scanPointSize = nextSize
    if (scanOverlay) {
      scanOverlay.material.size = scanPointSize
      draw()
    }
  }

  function setScanPoints(samples) {
    const count = Math.floor((samples?.length ?? 0) / 3)
    if (!map || count === 0) {
      if (scanOverlay) {
        dispose(scanOverlay)
        scanOverlay = null
        draw()
      }
      return
    }
    if (!scanOverlay || scanOverlay.geometry.attributes.position.count < count) {
      dispose(scanOverlay)
      const capacity = Math.max(128, 2 ** Math.ceil(Math.log2(count)))
      const position = new BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(DynamicDrawUsage)
      const geometry = new BufferGeometry().setAttribute('position', position)
      const material = coloredMaterial(PointsMaterial, palette, 'liveScan', {
        size: scanPointSize, sizeAttenuation: false, transparent: true, opacity: .94, depthWrite: false, fog: false,
      })
      scanOverlay = new Points(geometry, material)
      scanOverlay.frustumCulled = false
      scanOverlay.renderOrder = 3
      scene.add(scanOverlay)
    }
    const { geometry } = scanOverlay
    const position = geometry.attributes.position
    let written = 0
    for (let i = 0; i < count * 3; i += 3) {
      const x = samples[i], y = samples[i + 1], z = samples[i + 2]
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue
      const local = worldToMap(map, x, y)
      position.setXYZ(written++, local.x, z, -local.y)
    }
    geometry.setDrawRange(0, written)
    position.needsUpdate = true
    draw()
  }

  function setLayers(value) {
    const previous = options
    options = { ...defaults, ...value }
    if (grid) grid.visible = options.grid
    if (plan) plan.visible = options.plan
    if (path) path.visible = options.route
    if (points) points.visible = options.cloud
    updateMarkers()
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
    const recolor = ({ material }) => {
      const role = material?.userData?.appearanceRole
      if (role) material.color.set(palette[role])
    }
    scene.traverse(recolor)
    robot.traverse(recolor)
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
    if (changed) {
      setScanPoints(null)
      updatePeople()
    }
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
      clearPress()
      pickedPose = null
      robot.visible = target.visible = false
      setTopView(false)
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
      clearPress()
      pickedPose = null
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
      local: { x: location.x, y: localY },
      world: mapToWorld(map, location.x, localY),
      within: location.x >= 0 && location.x <= map.width && localY >= 0 && localY <= map.height,
    }
  }

  function updateCursor(event) {
    pointerEvent = event
    cursorDirty = true
    requestFrame()
  }

  function panOnPlane(event, anchor) {
    const location = pointerOnMap(event)?.local
    if (!location) return
    const translation = new Vector3(anchor.x - location.x, 0, location.y - anchor.y)
    camera.position.add(translation)
    controls.target.add(translation)
    orbitMoved = true
  }

  function updateDrag(event) {
    updateCursor(event)
    if (!press || press.id !== event.pointerId) return
    if (event.type === 'pointermove' && event.buttons !== (press.kind === 'pan' ? 2 : 1)) {
      cancelPress()
      return
    }
    if (press.kind === 'pan') {
      panOnPlane(event, press.anchor)
      draw()
      return
    }
    const result = pointerOnMap(event)
    if (!result) return
    if (Math.hypot(result.screen.x - press.start.x, result.screen.y - press.start.y) > 4) {
      press.pose.yaw = Math.atan2(result.world.y - press.pose.y, result.world.x - press.pose.x)
    }
    updateMarkers()
    draw()
  }

  const canvas = renderer.domElement
  function clearPress() {
    const id = press?.id
    if (press?.kind === 'pan') canvas.style.cursor = ''
    press = null
    if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
  }

  function cancelPress() {
    clearPress()
    updateMarkers()
    draw()
  }

  canvas.addEventListener('pointerdown', event => {
    if (!picking && !topView) return
    if (!picking && !press && !topDrag && event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
      topDrag = { id: event.pointerId, x: event.clientX, y: event.clientY }
      return
    }
    // Handle floor-plane gestures without letting OrbitControls rotate or pan the camera.
    event.stopImmediatePropagation()
    if (!graphicsAvailable || ![1, 2].includes(event.buttons) || ![0, 2].includes(event.button) || press) return
    if (!picking && event.button !== 2) return
    const result = pointerOnMap(event)
    if (!result || (event.button === 0 && !result.within)) return
    if (event.button === 2) {
      press = { kind: 'pan', id: event.pointerId, anchor: result.local }
      canvas.style.cursor = 'grabbing'
    } else {
      const yaw = pickedPose?.yaw ?? draftPose?.yaw ?? pose?.yaw ?? 0
      press = { kind: 'pose', id: event.pointerId, start: result.screen, pose: { ...result.world, yaw } }
    }
    canvas.setPointerCapture(event.pointerId)
    updateMarkers()
    draw()
  }, { ...eventOptions, capture: true })
  canvas.addEventListener('mousedown', event => {
    if (press && event.buttons !== (press.kind === 'pan' ? 2 : 1)) cancelPress()
  }, eventOptions)
  canvas.addEventListener('wheel', event => {
    if (!picking && !topView) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!graphicsAvailable || press?.kind === 'pose') return
    const anchor = pointerOnMap(event)?.local
    if (!anchor) return
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewportHeight : 1)
    camera.zoom = MathUtils.clamp(camera.zoom * Math.exp(-delta * .0013), controls.minZoom, controls.maxZoom)
    camera.updateProjectionMatrix()
    panOnPlane(event, anchor)
    updateCursor(event)
    draw()
  }, { ...eventOptions, capture: true, passive: false })
  canvas.addEventListener('contextmenu', event => {
    if (picking || topView) event.preventDefault()
  }, eventOptions)
  canvas.addEventListener('pointermove', event => {
    if (!topView || picking || press || !event.buttons) return
    if (!topDrag || event.pointerId !== topDrag.id || event.buttons !== 1
      || Math.hypot(event.clientX - topDrag.x, event.clientY - topDrag.y) <= 4) {
      updateCursor(event)
      event.stopPropagation()
      return
    }
    topDrag = null
    exitTopViewForOrbit()
  }, { ...eventOptions, capture: true })
  canvas.addEventListener('pointermove', updateDrag, eventOptions)
  canvas.addEventListener('pointerleave', () => updateCursor(null), eventOptions)
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(name, event => {
      if (topDrag?.id === event.pointerId) topDrag = null
      if (!press || press.id !== event.pointerId) return
      const completed = name === 'pointerup' && event.button === (press.kind === 'pan' ? 2 : 0)
      const completedPose = completed && press.kind === 'pose'
      if (completed) {
        updateDrag(event)
        if (completedPose) pickedPose = press.pose
      }
      clearPress()
      updateMarkers()
      if (completedPose) callbacks.picked(pickedPose)
      draw()
    }, eventOptions)
  }
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault()
    clearPress()
    updateMarkers()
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
    setMap, setLayers, setAppearance, setCloudStyle, setPose, setScanPoints, setScanPointSize, setDraftPose, setRoute, setPeople,
    setPicking(value) {
      if (picking === value) return
      if (value && !topView) clearMomentum()
      picking = value
      controls.enabled = !value
      topDrag = null
      clearPress()
      pickedPose = null
      updateMarkers()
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
        if (!topView) {
          const position = camera.position.clone()
          const center = controls.target.clone()
          clearMomentum()
          camera.position.copy(position)
          controls.target.copy(center)
        }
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
      personMarkers?.dispose()
      for (const child of [...scene.children]) dispose(child)
      dispose(robot)
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
