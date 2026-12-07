function randomSequence(seed) {
  const text = String(seed)
  let value = Array.from(text).reduce((hash, character) => Math.imul(hash, 31) + character.charCodeAt(0), 11) >>> 0
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0
    return value / 4294967296
  }
}

export function mapToWorld(map, x, y) {
  const angle = map.originYaw ?? 0
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return { x: (map.originX ?? 0) + x * cos - y * sin, y: (map.originY ?? 0) + x * sin + y * cos }
}

export function worldToMap(map, x, y) {
  const angle = map.originYaw ?? 0
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const dx = x - (map.originX ?? 0)
  const dy = y - (map.originY ?? 0)
  return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos }
}

export function mapContainsPoint(map, point) {
  if (!map || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return false
  const { x, y } = worldToMap(map, point.x, point.y)
  const tolerance = 1e-7
  return x >= -tolerance && y >= -tolerance && x <= map.width + tolerance && y <= map.height + tolerance
}

function hitDistance(origin, dx, dy, shape) {
  const nearlyVertical = Math.abs(dx) <= 1e-7
  const nearlyHorizontal = Math.abs(dy) <= 1e-7
  if (nearlyVertical && (origin.x < shape.x || origin.x > shape.x + shape.w)) return Infinity
  if (nearlyHorizontal && (origin.y < shape.y || origin.y > shape.y + shape.h)) return Infinity
  const tx1 = nearlyVertical ? -Infinity : (shape.x - origin.x) / dx
  const tx2 = nearlyVertical ? Infinity : (shape.x + shape.w - origin.x) / dx
  const ty1 = nearlyHorizontal ? -Infinity : (shape.y - origin.y) / dy
  const ty2 = nearlyHorizontal ? Infinity : (shape.y + shape.h - origin.y) / dy
  const near = Math.max(Math.min(tx1, tx2), Math.min(ty1, ty2))
  const far = Math.min(Math.max(tx1, tx2), Math.max(ty1, ty2))
  return far >= 0 && near <= far ? Math.max(.1, near) : Infinity
}

export function simulateScan(map, structures, pose) {
  const origin = worldToMap(map, pose.x, pose.y)
  const heading = (pose.yaw ?? 0) - (map.originYaw ?? 0)
  const radius = Math.max(2, Math.min(map.width, map.height) * .24)
  const rays = Array.from({ length: 56 }, (_, index) => {
    const yaw = heading + (index / 55 - .5) * Math.PI * 1.45
    const dx = Math.cos(yaw)
    const dy = Math.sin(yaw)
    let distance = radius
    for (const structure of structures) {
      distance = Math.min(distance, hitDistance(origin, dx, dy, structure))
    }
    return { x: origin.x + dx * distance, y: origin.y + dy * distance, hit: distance < radius }
  })
  return { origin, rays }
}

export function generateScene(map) {
  const random = randomSequence(map.seed ?? map.id ?? map.label)
  const width = map.width
  const height = map.height
  const length = Math.min(width, height)
  const upright = Math.min(5.25, Math.max(1.65, length * .105))
  const edge = Math.min(.44, length / 105)
  const doors = Math.max(1.3, width * .065)
  const endX = width * .955
  const endY = height * .945
  const lowX = width * .046
  const lowY = height * .062
  const split = width * (.52 + random() * .055)
  const wallColor = .83
  const structures = []

  function add(x, y, w, h, top, scanTone = .86, cap = true) {
    if (w <= 0 || h <= 0) return
    structures.push({ x, y, w, h, top, scanTone, cap })
  }

  // Main enclosure, with openings on the south and eastern passages.
  add(lowX, lowY, split - doors - lowX, edge, upright, wallColor)
  add(split, lowY, endX - split, edge, upright, wallColor)
  add(lowX, endY, endX - lowX, edge, upright, wallColor)
  add(lowX, lowY, edge, endY - lowY, upright, wallColor)
  add(endX, lowY, edge, height * .34, upright, wallColor)
  add(endX, height * .51, edge, endY - height * .51, upright, wallColor)

  // Low assembly beds and taller racks leave the central cross-aisle open.
  for (const [index, column] of [.135, .372, .655].entries()) {
    const x = width * column
    const bedWidth = width * (index === 2 ? .204 : .15)
    const bedHeight = height * (.085 + random() * .024)
    const bedY = height * (.225 + random() * .012)
    const bedTop = upright * (.35 + random() * .12)
    add(x, bedY, bedWidth, bedHeight, bedTop, .77)
    add(x + bedWidth * .045, bedY + bedHeight * .057, bedWidth * .89, edge * .82, bedTop * 1.16, 1)
    add(x + bedWidth * .16, bedY + bedHeight * .64, bedWidth * .64, edge * .79, bedTop * 1.15, .99)
  }

  for (const [index, section] of [.11, .293, .506, .76].entries()) {
    const x = width * section
    const y = height * (.615 + random() * .029)
    const w = width * (.123 + random() * .029)
    const h = height * (index % 2 ? .171 : .125)
    const top = upright * (.54 + random() * .25)
    const rackEdge = Math.max(edge, length * .014)
    add(x, y, rackEdge, h, top, .87)
    add(x + w - rackEdge, y, rackEdge, h, top, .87)
    add(x, y + h - rackEdge, w, rackEdge, top, .98)
    add(x + rackEdge, y + h * .56, w - rackEdge * 2, edge * .72, top * .58, 1)
    add(x + w * .145, y + h * .14, w * .71, h * .17, top * .32, .76)
  }

  // A small service area and perimeter posts break up the larger planes.
  add(width * .115, height * .503, width * .105, edge, upright * .8, .83)
  add(width * .115, height * .503, edge, height * .105, upright * .8, .83)
  add(width * .78, height * .52, width * .118, edge, upright * .6, .87)
  add(width * .78, height * .52, edge, height * .065, upright * .6, .87)
  for (const y of [height * .121, height * .88]) {
    for (const x of [.16, .39, .6, .82].map(fraction => width * fraction)) {
      add(x, y, edge * 1.3, edge * 1.3, upright * 1.12, 1)
    }
  }

  const positions = []
  const variation = []
  const density = Math.min(330, 18500 / Math.max(30, width + height))
  const jitter = Math.min(.1, length * .004)
  function push(x, y, z, strength) {
    positions.push(x, y, z)
    variation.push(strength * (.71 + random() * .29))
  }
  for (const shape of structures) {
    const { x, y, w, h, top, scanTone, cap } = shape
    const perimeter = (w + h) * 2
    const wallSamples = Math.ceil(perimeter * density)
    for (let index = 0; index < wallSamples; index++) {
      const side = random() * perimeter
      const scatter = (random() - .5) * jitter
      const t = random()
      const z = (Math.round(t * 37) / 37 + (random() - .5) * .011) * top
      if (side < w) push(x + side, y + scatter, z, scanTone)
      else if (side < w + h) push(x + w + scatter, y + side - w, z, scanTone)
      else if (side < w * 2 + h) push(x + side - w - h, y + h + scatter, z, scanTone)
      else push(x + scatter, y + side - 2 * w - h, z, scanTone)
    }
    if (!cap) continue
    const surfaceSamples = Math.min(2500, Math.ceil(w * h * density * .19))
    for (let index = 0; index < surfaceSamples; index++) {
      push(x + random() * w, y + random() * h, top + (random() - .5) * jitter, scanTone * .99)
    }
  }

  for (let index = 0; index < 8000; index++) {
    const x = width * random()
    const y = height * random()
    if (structures.some(shape => x >= shape.x && x <= shape.x + shape.w && y >= shape.y && y <= shape.y + shape.h)) continue
    const z = (random() - .44) * jitter
    const aisles = Math.sin(y * 33 / height + x * 15 / width)
    push(x, y, z, .2 + Math.max(0, aisles) * .1)
  }

  return {
    structures,
    positions: new Float32Array(positions),
    variation: new Float32Array(variation),
    top: upright,
  }
}
