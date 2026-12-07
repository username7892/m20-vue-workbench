import { CanvasTexture, Group, LinearFilter, Matrix4, Sprite, SpriteMaterial, SRGBColorSpace, Vector3 } from 'three'

const badgeHeight = 42
const pinSize = 20
const outline = '#f2edff'

function artCanvas() {
  const canvas = document.createElement('canvas')
  return [canvas, canvas.getContext('2d')]
}

function textureFrom(canvas) {
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.minFilter = LinearFilter
  texture.generateMipmaps = false
  return texture
}

function drawPersonBadge(personCount, rfidCount, status) {
  const [canvas, context] = artCanvas()
  if (!context) return null
  const titleFont = '750 15px system-ui, sans-serif'
  const statusFont = '600 11px system-ui, sans-serif'
  const recorded = status === 'recorded'
  // Preserve the existing callout sizes for detected and recorded events.
  const width = recorded ? 134 : 124
  canvas.width = width * 2
  canvas.height = badgeHeight * 2
  context.scale(2, 2)

  context.fillStyle = '#271854'
  context.strokeStyle = outline
  context.lineWidth = 1.5
  context.beginPath()
  context.roundRect(1, 1, width - 2, badgeHeight - 2, 9)
  context.fill()
  context.stroke()

  context.fillStyle = recorded ? '#7059f4' : '#5741ef'
  context.beginPath()
  context.roundRect(6, 6, 31, 30, 6)
  context.fill()
  context.fillStyle = '#ffffff'
  context.beginPath()
  context.arc(21.5, 13.8, 3.1, 0, Math.PI * 2)
  context.fill()
  context.strokeStyle = '#ffffff'
  context.lineWidth = 2.4
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.beginPath()
  context.moveTo(15.2, 22.4)
  context.lineTo(21.5, 19.2)
  context.lineTo(27.8, 22.4)
  context.moveTo(21.5, 19.2)
  context.lineTo(21.5, 25.2)
  context.lineTo(18.4, 31)
  context.moveTo(21.5, 25.2)
  context.lineTo(24.6, 31)
  context.stroke()

  context.textBaseline = 'middle'
  context.font = titleFont
  context.fillText(`人员 ${personCount}`, 45, 13.5, width - 55)
  context.font = statusFont
  context.fillStyle = '#ddd5ff'
  context.fillText(`RFID 标签数 ${rfidCount}`, 45, 29, width - 55)
  return { texture: textureFrom(canvas), width }
}

function drawPin() {
  const [canvas, context] = artCanvas()
  if (!context) return null
  canvas.width = canvas.height = pinSize * 2
  context.scale(2, 2)
  const center = pinSize / 2
  context.fillStyle = '#35208a'
  context.strokeStyle = outline
  context.lineWidth = 1.8
  context.beginPath()
  context.arc(center, center, 8.4, 0, Math.PI * 2)
  context.fill()
  context.stroke()
  context.fillStyle = '#a99aff'
  context.beginPath()
  context.arc(center, center, 4.6, 0, Math.PI * 2)
  context.fill()
  context.fillStyle = '#ffffff'
  context.beginPath()
  context.arc(center, center, 1.9, 0, Math.PI * 2)
  context.fill()
  return textureFrom(canvas)
}

function overlaySprite(material) {
  const sprite = new Sprite(new SpriteMaterial({
    depthTest: false,
    depthWrite: false,
    fog: false,
    sizeAttenuation: false,
    toneMapped: false,
    ...material,
  }))
  sprite.frustumCulled = false
  return sprite
}

function bounds(left, top, width, height) {
  return { left, top, right: left + width, bottom: top + height }
}

function overlap(a, b) {
  return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
}

function badgePlacement(anchor, width, viewWidth, viewHeight, occupied) {
  const side = width / 2 + 27
  const lift = badgeHeight / 2 + 35
  const farSide = anchor.x <= viewWidth / 2 ? -side : side
  const offsets = [
    [farSide, -lift], [-farSide, -lift], [farSide, lift], [-farSide, lift],
    [0, -lift - 17], [0, lift + 17], [farSide, 0], [-farSide, 0],
  ]
  const positions = offsets.map(([dx, dy]) => [anchor.x + dx - width / 2, anchor.y + dy - badgeHeight / 2])
  const controls = occupied.filter(box => box.kind === 'minimap' || box.kind === 'camera')
  if (controls.length) {
    const lefts = [anchor.x - width / 2, viewWidth - width - 6, ...controls.map(box => box.right + 4)]
    const tops = controls.flatMap(box => [box.top - badgeHeight - 4, box.bottom + 4])
    for (const left of lefts) {
      for (const top of tops) positions.push([left, top])
    }
  }
  const topLimit = 42
  const bottomInset = viewWidth <= 520 ? 66 : 47
  let best
  let bestOverlap = Infinity
  for (const [x, y] of positions) {
    const left = Math.max(6, Math.min(viewWidth - width - 6, x))
    const top = Math.max(topLimit, Math.min(viewHeight - badgeHeight - bottomInset, y))
    const box = bounds(left, top, width, badgeHeight)
    const blocksControls = controls.some(control => overlap(box, control) > 0)
    const area = (blocksControls ? viewWidth * viewHeight : 0) + occupied.reduce((total, other) => total + overlap(box, other), 0)
    if (area === 0) return box
    if (area < bestOverlap) {
      best = box
      bestOverlap = area
    }
  }
  return best
}

export function createPersonMarkers3D() {
  const group = new Group()
  group.name = '人员标记'
  group.renderOrder = 5
  // Keep the leaders below the route labels while pins and badges stay above them.
  const leaders = new Group()
  leaders.renderOrder = 3
  group.add(leaders)
  const markers = new Map()
  let pinTexture = null
  const lastView = new Matrix4()
  const lastProjection = new Matrix4()
  const projected = new Vector3()
  let lastWidth = 0
  let lastHeight = 0
  let lastRouteVisible = false
  let dirty = true

  function removeMarker(key) {
    const { badge, pin, leader } = markers.get(key)
    badge.material.map.dispose()
    for (const sprite of [badge, pin, leader]) {
      sprite.removeFromParent()
      sprite.material.dispose()
    }
    markers.delete(key)
    dirty = true
  }

  function update(people) {
    const removed = new Set(markers.keys())
    for (const [index, person] of people.entries()) {
      if (!person) continue
      const { x, y, z = 0, id = index } = person
      if (![x, y, z].every(Number.isFinite)) continue
      removed.delete(id)
      const text = typeof person.label === 'string' ? person.label.trim() : ''
      const label = text || `人员 ${String(index + 1).padStart(2, '0')}`
      const status = person.status === 'recorded' ? 'recorded' : 'detected'
      const personCount = Number.isSafeInteger(person.personCount) ? person.personCount : 1
      const rfidCount = Array.isArray(person.rfidTags) ? person.rfidTags.length : 0
      let marker = markers.get(id)
      if (marker?.label !== label || marker?.status !== status ||
        marker?.personCount !== personCount || marker?.rfidCount !== rfidCount) {
        if (marker) removeMarker(id)
        const artwork = drawPersonBadge(personCount, rfidCount, status)
        if (!artwork) continue
        pinTexture ??= drawPin()
        const badge = overlaySprite({ map: artwork.texture })
        const pin = overlaySprite({ map: pinTexture })
        const leader = overlaySprite({ color: '#a691ff' })
        badge.name = label
        leader.renderOrder = 14
        pin.renderOrder = 15
        badge.renderOrder = 16
        leaders.add(leader)
        group.add(pin, badge)
        marker = { id, badge, pin, leader, label, status, personCount, rfidCount, width: artwork.width }
        markers.set(id, marker)
        dirty = true
      }
      const { position } = marker.pin
      if (position.x !== x || position.y !== y || position.z !== z) {
        position.set(x, y, z)
        dirty = true
      }
    }
    for (const key of removed) removeMarker(key)
  }

  function fitToViewport(camera, width, height, routeGroup, getReservedBoxes) {
    if (!group.visible || width <= 0 || height <= 0) {
      dirty = true
      return
    }
    if (!markers.size) {
      if (!dirty) return
      dirty = false
      return []
    }
    camera.updateWorldMatrix(true, false)
    const { matrixWorldInverse, projectionMatrix } = camera
    const routeVisible = Boolean(routeGroup?.visible)
    if (!dirty && lastWidth === width && lastHeight === height && lastRouteVisible === routeVisible &&
      lastView.equals(matrixWorldInverse) && lastProjection.equals(projectionMatrix)) return
    dirty = false
    lastWidth = width
    lastHeight = height
    lastRouteVisible = routeVisible
    lastView.copy(matrixWorldInverse)
    lastProjection.copy(projectionMatrix)

    const unitsPerPixelX = 2 / (projectionMatrix.elements[0] * width)
    const unitsPerPixelY = 2 / (projectionMatrix.elements[5] * height)
    const occupied = getReservedBoxes?.() ?? []
    if (routeVisible) {
      for (const sprite of routeGroup.children) {
        if (!sprite.isSprite || !sprite.visible) continue
        projected.copy(sprite.position).project(camera)
        const x = width * (1 + projected.x) / 2
        const y = height * (1 - projected.y) / 2
        const depth = camera.isPerspectiveCamera && sprite.material.sizeAttenuation
          ? -projected.copy(sprite.position).applyMatrix4(matrixWorldInverse).z : 1
        if (depth <= 0) continue
        const labelWidth = sprite.scale.x / (unitsPerPixelX * depth)
        const labelHeight = sprite.scale.y / (unitsPerPixelY * depth)
        occupied.push(bounds(x - labelWidth / 2 - 4, y - labelHeight / 2 - 4, labelWidth + 8, labelHeight + 8))
      }
    }

    const visible = []
    for (const marker of markers.values()) {
      const { pin, badge, leader } = marker
      projected.copy(pin.position).project(camera)
      const inView = Math.abs(projected.z) <= 1 && Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1
      pin.visible = badge.visible = leader.visible = inView
      if (!inView) continue
      const x = width * (1 + projected.x) / 2
      const y = height * (1 - projected.y) / 2
      occupied.push(bounds(x - 12, y - 12, 24, 24))
      visible.push({ marker, x, y, z: projected.z })
    }

    const targets = []
    for (const anchor of visible) {
      const { marker, x, y, z } = anchor
      const { pin, badge, leader } = marker
      const box = badgePlacement(anchor, marker.width, width, height, occupied)
      targets.push({
        id: marker.id, label: marker.label, personCount: marker.personCount, rfidCount: marker.rfidCount,
        ...box, width: marker.width, height: badgeHeight,
      })
      const centerX = (box.left + box.right) / 2
      const centerY = (box.top + box.bottom) / 2
      badge.position.set(2 * centerX / width - 1, 1 - 2 * centerY / height, z).unproject(camera)
      badge.scale.set(marker.width * unitsPerPixelX, badgeHeight * unitsPerPixelY, 1)
      pin.scale.set(pinSize * unitsPerPixelX, pinSize * unitsPerPixelY, 1)
      occupied.push(bounds(box.left - 4, box.top - 4, marker.width + 8, badgeHeight + 8))

      const dx = Math.max(box.left, Math.min(box.right, x)) - x
      const dy = Math.max(box.top, Math.min(box.bottom, y)) - y
      const length = Math.hypot(dx, dy)
      leader.visible = length > pinSize / 2
      leader.position.set(2 * (x + dx / 2) / width - 1, 1 - 2 * (y + dy / 2) / height, z).unproject(camera)
      leader.scale.set(length * unitsPerPixelX, 2.5 * unitsPerPixelY, 1)
      leader.material.rotation = Math.atan2(-dy, dx)
    }
    return targets
  }

  function dispose() {
    for (const key of markers.keys()) removeMarker(key)
    pinTexture?.dispose()
    leaders.removeFromParent()
    group.removeFromParent()
  }

  function invalidateLayout() {
    dirty = true
  }

  return { group, update, fitToViewport, invalidateLayout, dispose }
}
