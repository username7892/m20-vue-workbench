import { generateScene, mapToWorld, simulateScan, worldToMap } from './generateScene.js'
import { mapAppearance, occupancyAppearance } from './mapAppearance.js'
import { archivedCells, archivedRasterCanvas } from './archivedRaster.js'
import { rasterCanvas, simulatedRasterCanvas } from './rasterCanvas.js'

const defaultLayers = {
  grid: true, plan: true, scan: false, cloud: true, route: true, target: true, robot: true, clean: false,
}

function interval(value) {
  const power = 10 ** Math.floor(Math.log10(value))
  const ratio = value / power
  return (ratio <= 1 ? 1 : ratio <= 2 ? 2 : ratio <= 5 ? 5 : 10) * power
}

function collectProjection(map, xyz, live, clean) {
  const density = Math.min(11, 1040 / Math.max(map.width, map.height))
  const width = Math.max(1, Math.ceil(map.width * density))
  const height = Math.max(1, Math.ceil(map.height * density))
  const bins = new Uint16Array(width * height)
  let count = 0
  for (let index = 0; index + 2 < xyz.length; index += 3) {
    const x = xyz[index], y = xyz[index + 1], z = xyz[index + 2]
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue
    count++
    if (!live && z < .1 && clean) continue
    const local = live ? worldToMap(map, x, y) : { x, y }
    const column = Math.floor(local.x * density)
    const row = height - 1 - Math.floor(local.y * density)
    if (column < 0 || column >= width || row < 0 || row >= height) continue
    const bin = row * width + column
    bins[bin] = Math.min(bins[bin] + 1, 32767)
  }

  return { width, height, bins, count }
}

function projectionTexture(projection, clean, palette) {
  const { width, height, bins } = projection
  const texture = rasterCanvas(width, height)
  const context = texture.getContext('2d')
  const image = context.createImageData(width, height)
  const color = Number.parseInt(palette.projection.slice(1), 16)
  const red = (color >> 16) & 255
  const green = (color >> 8) & 255
  const blue = color & 255
  for (let index = 0; index < bins.length; index++) {
    const hits = bins[index]
    if (!hits || (clean && hits < 2)) continue
    const offset = index * 4
    image.data[offset] = red
    image.data[offset + 1] = green
    image.data[offset + 2] = blue
    image.data[offset + 3] = Math.min(210, 27 + Math.log1p(hits) * 62)
  }
  context.putImageData(image, 0, 0)
  return texture
}

export function createOccupancyRenderer(canvas, callbacks, { smoothFollow = false, sceneStyle = false, requirePoseDrag = false } = {}) {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D unavailable')
  const controller = new AbortController()
  const pointerOptions = { signal: controller.signal }
  let map = null
  let signature = null
  let source = null
  let live = null
  let rawRaster = null
  let archiveGrid = null
  let projectionData = null
  let pointsRaster = null
  let occupancyRaster = null
  const paletteFor = sceneStyle ? occupancyAppearance : value => mapAppearance(value).plan
  let palette = paletteFor('dark')
  let layers = defaultLayers
  let route = []
  let pose = null
  let draftPose = null
  let following = false
  let followTime = null
  let picking = false
  let pointPicking = false
  let pointAdjusting = false
  let gesture = null
  let pendingPointer = null
  let reportedCursor = null
  let needsPaint = false
  let animation = 0
  let backdrop = null
  const view = { width: 0, height: 0, zoom: 1, offsetX: 0, offsetY: 0 }

  function projection() {
    const padding = Math.min(55, view.width * .11, view.height * .13)
    const fit = Math.max(.0001, Math.min(
      (view.width - padding * 2) / map.width, (view.height - padding * 2) / map.height,
    ))
    const scale = fit * view.zoom
    return {
      fit, scale,
      left: (view.width - map.width * scale) / 2 + view.offsetX,
      bottom: (view.height + map.height * scale) / 2 + view.offsetY,
    }
  }

  function screenFromLocal(x, y) {
    const p = projection()
    return { x: p.left + x * p.scale, y: p.bottom - y * p.scale }
  }

  function worldFromScreen(point) {
    const p = projection()
    const x = (point.x - p.left) / p.scale
    const y = (p.bottom - point.y) / p.scale
    return { x, y, within: x >= 0 && x <= map.width && y >= 0 && y <= map.height, world: mapToWorld(map, x, y) }
  }

  function polyline(points) {
    context.beginPath()
    points.forEach(({ x, y }, index) => index ? context.lineTo(x, y) : context.moveTo(x, y))
    context.stroke()
  }

  function drawGrid(p) {
    if (!layers.grid) return
    const step = interval(30 / p.scale)
    for (const major of [false, true]) {
      context.beginPath()
      context.lineWidth = 1
      context.strokeStyle = major ? palette.gridMajor : palette.gridMinor
      const xmin = Math.floor(-p.left / p.scale / step)
      const xmax = Math.ceil((view.width - p.left) / p.scale / step)
      const ymin = Math.floor((p.bottom - view.height) / p.scale / step)
      const ymax = Math.ceil(p.bottom / p.scale / step)
      for (let index = xmin; index <= xmax; index++) {
        if ((index % 5 === 0) !== major) continue
        const x = Math.round(p.left + index * step * p.scale) + .5
        context.moveTo(x, 0)
        context.lineTo(x, view.height)
      }
      for (let index = ymin; index <= ymax; index++) {
        if ((index % 5 === 0) !== major) continue
        const y = Math.round(p.bottom - index * step * p.scale) + .5
        context.moveTo(0, y)
        context.lineTo(view.width, y)
      }
      context.stroke()
    }

    const meters = interval(45 / p.scale)
    const length = meters * p.scale
    const left = sceneStyle ? 14 : view.width - length - 20
    const right = left + length
    const y = sceneStyle ? 28 : view.height - 16
    context.strokeStyle = palette.scale
    polyline([{ x: left, y: y - 5 }, { x: left, y },
      { x: right, y }, { x: right, y: y - 5 }])
    context.textAlign = 'center'
    context.fillStyle = palette.scale
    context.font = '11px ui-monospace, monospace'
    context.fillText(`${Number(meters.toPrecision(2))} m`, left + length / 2, y - 7)
  }

  function drawScene(p) {
    const width = map.width * p.scale
    const height = map.height * p.scale
    const top = p.bottom - height
    context.fillStyle = palette.slab
    context.fillRect(p.left, top, width, height)
    context.imageSmoothingEnabled = false
    if (layers.plan && occupancyRaster) context.drawImage(occupancyRaster, p.left, top, width, height)
    if (layers.cloud && pointsRaster) context.drawImage(pointsRaster, p.left, top, width, height)
    context.strokeStyle = palette.boundary
    context.lineWidth = 1
    context.strokeRect(p.left, top, width, height)
    drawGrid(p)
  }

  function routeScreenPoints() {
    return route.flatMap((point, index) => {
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return []
      const local = worldToMap(map, point.x, point.y)
      return [{ ...screenFromLocal(local.x, local.y), index, routeIndex: point.routeIndex ?? index + 1, selected: point.selected, visited: point.visited }]
    })
  }

  function nearestRouteIndex(pixel) {
    let distanceLimit = 13
    let routeIndex = null
    for (const point of routeScreenPoints()) {
      const distance = Math.hypot(point.x - pixel.x, point.y - pixel.y)
      if (distance >= distanceLimit) continue
      distanceLimit = distance
      routeIndex = point.routeIndex
    }
    return routeIndex
  }

  function drawRoute() {
    if (!(layers.route || layers.target) || !route.length) return
    const points = routeScreenPoints()
    if (!points.length) return
    const progress = points.some(point => typeof point.visited === 'boolean')
    context.save()
    if (layers.route) {
      context.lineJoin = 'round'
      if (progress) {
        for (const visited of [true, false]) {
          context.strokeStyle = visited ? palette.routeVisited : palette.route
          context.lineWidth = visited ? 3.8 : 2.2
          context.setLineDash(visited ? [] : [8, 5])
          for (let index = 1; index < points.length; index++) {
            const end = points[index], start = points[index - 1]
            if (end.visited === visited && end.index === start.index + 1) polyline([start, end])
          }
        }
      } else {
        context.strokeStyle = palette.route
        context.lineWidth = 2
        context.setLineDash([8, 5])
        polyline(points)
      }
      context.setLineDash([])
      context.font = '10px ui-monospace, monospace'
      context.textAlign = 'center'
      context.textBaseline = 'middle'
      const drawnPoints = progress ? [...points].sort((a, b) => Number(b.visited) - Number(a.visited)) : points
      for (const [index, point] of drawnPoints.entries()) {
        const adjusting = pointAdjusting && point.selected
        const loop = !progress && index > 0 && index === points.length - 1 && point.x === points[0].x && point.y === points[0].y
        if (loop && !adjusting) continue
        context.beginPath()
        context.arc(point.x, point.y, adjusting ? 10 : point.visited ? 10 : 7.5, 0, Math.PI * 2)
        context.fillStyle = palette.nodeFill
        context.fill()
        context.strokeStyle = adjusting ? palette.draft : point.visited ? palette.routeVisited : palette.route
        context.lineWidth = adjusting ? 3 : 2
        context.stroke()
        context.fillStyle = adjusting ? palette.draft : point.visited ? palette.routeVisited : palette.routeLight
        context.fillText(point.routeIndex, point.x, point.y + .3)
      }
    }
    if (layers.target) {
      const { x, y } = points.at(-1)
      context.strokeStyle = palette.routeLight
      context.lineWidth = 1.2
      polyline([{ x: x - 12, y }, { x, y: y - 12 }, { x: x + 12, y }, { x, y: y + 12 }, { x: x - 12, y }])
    }
    context.restore()
  }

  function drawScan() {
    if (!layers.scan || !pose || !source) return
    const { origin, rays } = simulateScan(map, source.structures, pose)
    const start = screenFromLocal(origin.x, origin.y)
    context.strokeStyle = palette.scanLine
    context.fillStyle = palette.scanHit
    context.lineWidth = 1
    for (const ray of rays) {
      const contact = screenFromLocal(ray.x, ray.y)
      polyline([start, contact])
      if (ray.hit) context.fillRect(contact.x - 1, contact.y - 1, 2, 2)
    }
  }

  function drawPose(value, draft = false) {
    if (!value) return
    const local = worldToMap(map, value.x, value.y)
    const point = screenFromLocal(local.x, local.y)
    context.save()
    context.translate(point.x, point.y)
    context.rotate((map.originYaw ?? 0) - (value.yaw ?? 0))
    if (draft) context.scale(2.1, 2.1)
    const markerColor = draft ? palette.draft : palette.robot
    context.fillStyle = markerColor ?? palette.route
    context.strokeStyle = palette.robotFill
    context.lineWidth = 1
    context.lineJoin = 'round'
    context.beginPath()
    context.moveTo(8, 0)
    context.lineTo(-5, -4.5)
    context.lineTo(-2.5, 0)
    context.lineTo(-5, 4.5)
    context.closePath()
    context.fill()
    context.stroke()
    context.restore()
  }

  function draw() {
    if (view.width < 1 || view.height < 1) return
    if (!sceneStyle && !backdrop) {
      backdrop = context.createRadialGradient(view.width * .52, view.height * .45, 8, view.width * .52, view.height * .45, view.width * .67)
      backdrop.addColorStop(0, palette.glow)
      backdrop.addColorStop(1, palette.backdrop)
    }
    context.fillStyle = sceneStyle ? palette.backdrop : backdrop
    context.fillRect(0, 0, view.width, view.height)
    if (!map) return
    const projected = projection()
    drawScene(projected)
    drawScan()
    drawRoute()
    if (layers.robot) drawPose(pose)
    if (picking) drawPose(gesture?.kind === 'pose' ? gesture.pose : draftPose, true)
  }

  function frame(now) {
    animation = 0
    const pixel = consumePointer()
    const followMoved = smoothFollow && updateFollow(now)
    if (needsPaint || followMoved) {
      needsPaint = false
      draw()
    }
    if (pixel) updateCursor(pixel)
  }

  function scheduleFrame() {
    if (!animation) animation = requestAnimationFrame(frame)
  }

  function schedule() {
    needsPaint = true
    scheduleFrame()
  }

  function updateFollow(now) {
    if (!map || !pose || !following) return false
    if (smoothFollow && (now === undefined || view.width < 1 || view.height < 1)) return false
    const local = worldToMap(map, pose.x, pose.y)
    const scale = projection().scale
    const targetX = (map.width / 2 - local.x) * scale
    const targetY = (local.y - map.height / 2) * scale
    const dx = targetX - view.offsetX
    const dy = targetY - view.offsetY
    if (smoothFollow && Math.hypot(dx, dy) > .15) {
      const elapsed = followTime === null ? 1000 / 60 : Math.min(now - followTime, 50)
      const fraction = 1 - Math.exp(-elapsed / 100)
      view.offsetX += dx * fraction
      view.offsetY += dy * fraction
      followTime = now
      scheduleFrame()
    } else {
      view.offsetX = targetX
      view.offsetY = targetY
      followTime = null
    }
    return dx !== 0 || dy !== 0
  }

  function setFollowing(value, manual = false) {
    if (following === value) return
    following = value
    followTime = null
    callbacks.following(value, manual)
  }

  function setFollowMode(enabled, manual = false) {
    const value = enabled && Boolean(map && pose) && !picking && !pointPicking && !pointAdjusting
    if (value !== following) {
      setFollowing(value, manual)
      updateFollow()
      schedule()
    }
    return following
  }

  function resize() {
    const bounds = canvas.getBoundingClientRect()
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    view.width = bounds.width
    view.height = bounds.height
    canvas.width = Math.max(1, Math.round(view.width * ratio))
    canvas.height = Math.max(1, Math.round(view.height * ratio))
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    backdrop = null
    updateFollow()
    schedule()
  }

  function reset(manual = false) {
    setFollowing(false, manual)
    view.zoom = 1
    view.offsetX = 0
    view.offsetY = 0
    callbacks.zoom(view.zoom)
    schedule()
  }

  function zoom(ratio, anchor = { x: view.width / 2, y: view.height / 2 }) {
    if (!map) return
    const current = worldFromScreen(anchor)
    view.zoom = Math.max(.45, Math.min(20, view.zoom * ratio))
    if (following) updateFollow()
    else {
      const updated = screenFromLocal(current.x, current.y)
      view.offsetX += anchor.x - updated.x
      view.offsetY += anchor.y - updated.y
    }
    callbacks.zoom(view.zoom)
    schedule()
  }

  function renderTextures() {
    occupancyRaster = map?.archived ? archivedRasterCanvas(archiveGrid, palette, layers.clean)
      : map ? simulatedRasterCanvas(map, source?.structures ?? [], palette, layers.clean) : null
    pointsRaster = projectionData ? projectionTexture(projectionData, layers.clean, palette) : null
  }

  function prepareLayers() {
    const positions = live ?? source?.positions
    projectionData = map && positions ? collectProjection(map, positions, Boolean(live), layers.clean) : null
    renderTextures()
    callbacks.count(projectionData?.count ?? 0)
  }

  function cursor(event, bounds = canvas.getBoundingClientRect()) {
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
  }

  function reportCursor(value) {
    if (value === reportedCursor || (value && reportedCursor &&
      Math.abs(value.x - reportedCursor.x) < 1e-9 && Math.abs(value.y - reportedCursor.y) < 1e-9)) return
    reportedCursor = value
    callbacks.cursor(value)
  }

  function updateCursor(pixel) {
    const selected = worldFromScreen(pixel)
    reportCursor(selected.within ? selected.world : null)
  }

  function trackGestureMovement(event) {
    if (gesture.kind === 'pan' ||
      Math.hypot(event.clientX - gesture.startClientX, event.clientY - gesture.startClientY) <= 4) return
    if (gesture.kind === 'pose') gesture.heading = event
    else gesture.kind = 'pan'
  }

  function applyPointer(event) {
    if (!map) return null
    const active = gesture?.id === event.pointerId ? gesture : null
    const pixel = cursor(event, active?.bounds)
    if (active?.kind === 'pan') {
      const dx = pixel.x - active.last.x
      const dy = pixel.y - active.last.y
      view.offsetX += dx
      view.offsetY += dy
      active.last = pixel
      needsPaint ||= Boolean(dx || dy)
    } else if (active?.kind === 'pose' && active.heading) {
      const { world } = worldFromScreen(cursor(active.heading, active.bounds))
      active.pose.yaw = Math.atan2(world.y - active.pose.y, world.x - active.pose.x)
      active.heading = null
      needsPaint = true
    }
    return pixel
  }

  function consumePointer() {
    const event = pendingPointer
    pendingPointer = null
    return event ? applyPointer(event) : null
  }

  function clearGesture() {
    const id = gesture?.id
    gesture = null
    pendingPointer = null
    if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
  }

  canvas.addEventListener('pointerdown', event => {
    if (!map || gesture || ![0, 1, 2].includes(event.button)) return
    const bounds = canvas.getBoundingClientRect()
    const start = cursor(event, bounds)
    const initial = {
      id: event.pointerId, bounds, start, last: start, startClientX: event.clientX, startClientY: event.clientY,
    }
    if (picking && event.button === 0 && !event.altKey) {
      const selected = worldFromScreen(start)
      if (!selected.within) return
      gesture = { ...initial, kind: 'pose', pose: { ...selected.world, yaw: draftPose?.yaw ?? pose?.yaw ?? 0 } }
      schedule()
    } else {
      setFollowing(false, true)
      let kind = 'pan'
      if (pointAdjusting && event.button === 2 && !event.altKey) kind = 'point-adjust'
      else if (pointPicking && !pointAdjusting && event.button === 0 && !event.altKey) kind = 'point'
      gesture = { ...initial, kind }
    }
    pendingPointer = null
    canvas.setPointerCapture(event.pointerId)
  }, pointerOptions)
  canvas.addEventListener('pointermove', event => {
    if (!map || (gesture && gesture.id !== event.pointerId)) return
    if (gesture) trackGestureMovement(event)
    pendingPointer = event
    scheduleFrame()
  }, pointerOptions)
  canvas.addEventListener('pointerleave', () => {
    if (!gesture) pendingPointer = null
    reportCursor(null)
  }, pointerOptions)
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(name, event => {
      if (gesture?.id !== event.pointerId) return
      const hasPosePreview = gesture.kind === 'pose'
      if (name === 'pointerup') {
        trackGestureMovement(event)
        const pixel = applyPointer(event)
        if (pixel) updateCursor(pixel)
        const { kind, pose, start } = gesture
        if (kind === 'pose' && (!requirePoseDrag || Math.hypot(event.clientX - gesture.startClientX, event.clientY - gesture.startClientY) > 4)) {
          callbacks.picked(pose)
        }
        if (kind === 'point') {
          const selected = worldFromScreen(start)
          if (selected.within) callbacks.pointPicked?.(selected.world)
        }
        if (kind === 'point-adjust') {
          const { world, within } = worldFromScreen(start)
          callbacks.pointRightPicked?.({ ...world, within, routeIndex: within ? nearestRouteIndex(start) : null })
        }
      } else {
        consumePointer()
        reportCursor(null)
      }
      clearGesture()
      if (hasPosePreview) schedule()
      else if (needsPaint) scheduleFrame()
    }, pointerOptions)
  }
  canvas.addEventListener('contextmenu', event => event.preventDefault(), pointerOptions)
  canvas.addEventListener('wheel', event => {
    event.preventDefault()
    if (gesture?.kind === 'pose') return
    const pixel = consumePointer()
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? view.height : 1)
    zoom(Math.exp(-.0013 * delta), cursor(event))
    if (pixel) updateCursor(pixel)
  }, { ...pointerOptions, passive: false })
  canvas.addEventListener('keydown', event => {
    if (!map) return
    const directional = {
      ArrowLeft: [24, 0], ArrowRight: [-24, 0], ArrowUp: [0, 24], ArrowDown: [0, -24],
    }[event.key]
    if (directional) {
      event.preventDefault()
      setFollowing(false, true)
      view.offsetX += directional[0]
      view.offsetY += directional[1]
      schedule()
    } else if (event.key === '+' || event.key === '=' || event.key === '-') {
      event.preventDefault()
      zoom(event.key === '-' ? .8 : 1.25)
    } else if (event.key === 'Home') {
      event.preventDefault()
      reset(true)
    }
  }, pointerOptions)

  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()

  return {
    setMap(value, points, raster) {
      const key = value && JSON.stringify([
        value.id, value.seed, value.archived, value.width, value.height, value.originX, value.originY, value.originYaw,
        value.widthCells, value.heightCells, value.negate, value.freeThresh, value.occupiedThresh,
      ])
      const changed = signature !== key
      signature = key
      map = value
      const pointChanged = live !== (points ?? null)
      live = points ?? null
      if (changed || pointChanged) source = map && !map.archived && !live ? generateScene(map) : null
      const rasterChanged = rawRaster !== (raster ?? null)
      rawRaster = raster ?? null
      if (changed || rasterChanged) archiveGrid = map?.archived ? archivedCells(map, rawRaster) : null
      if (changed) {
        clearGesture()
        reportCursor(null)
        reset()
      }
      if (changed || pointChanged) prepareLayers()
      else if (rasterChanged) renderTextures()
      schedule()
    },
    setPose(value) {
      pose = value
      if (!value) setFollowing(false)
      updateFollow()
      schedule()
    },
    setDraftPose(value) {
      draftPose = value
      schedule()
    },
    setRoute(value) {
      route = value
      schedule()
    },
    setLayers(value) {
      const wasClean = layers.clean
      layers = { ...defaultLayers, ...value }
      if (wasClean !== layers.clean) prepareLayers()
      schedule()
    },
    setAppearance(value) {
      const current = paletteFor(value)
      if (palette === current) return
      palette = current
      backdrop = null
      renderTextures()
      schedule()
    },
    setPicking(value) {
      if (picking === value) return
      picking = value
      clearGesture()
      if (value) setFollowing(false)
      schedule()
    },
    setPointPicking(value) {
      if (pointPicking === value) return
      pointPicking = value
      clearGesture()
      if (value) setFollowing(false)
      schedule()
    },
    setPointAdjusting(value) {
      if (pointAdjusting === value) return
      pointAdjusting = value
      clearGesture()
      if (value) setFollowing(false)
      schedule()
    },
    setFollowMode,
    follow: () => setFollowMode(!following, true),
    reset: () => reset(true),
    top: () => reset(true),
    dispose() {
      setFollowing(false)
      reportCursor(null)
      controller.abort()
      clearGesture()
      observer.disconnect()
      cancelAnimationFrame(animation)
    },
  }
}
