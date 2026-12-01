import * as THREE from 'three'

const labelFont = '700 12px system-ui, sans-serif'
const lineHeight = 16
const padding = 7
const maxTextWidth = 166
const fontColors = { pending: '#ffdb86', visited: '#baffd2' }

function labelTexture(entries, visited) {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) return null
  context.font = labelFont

  const rows = [[]]
  let rowWidth = 0
  let contentWidth = 0
  const separatorWidth = context.measureText(' / ').width
  for (const entry of entries) {
    const text = `P${entry.number}`
    const width = context.measureText(text).width
    if (rowWidth && rowWidth + separatorWidth + width > maxTextWidth) {
      rows.push([])
      rowWidth = 0
    }
    const row = rows[rows.length - 1]
    if (row.length) rowWidth += separatorWidth
    row.push({ text, x: rowWidth, color: entry.visited ? fontColors.visited : fontColors.pending })
    rowWidth += width
    contentWidth = Math.max(contentWidth, rowWidth)
  }

  const width = Math.ceil(contentWidth) + padding * 2
  const height = rows.length * lineHeight + 6
  canvas.width = width * 2
  canvas.height = height * 2
  context.scale(2, 2)
  context.beginPath()
  context.roundRect(0.5, 0.5, width - 1, height - 1, 5)
  context.fillStyle = 'rgba(15, 24, 38, 0.97)'
  context.fill()
  context.strokeStyle = visited ? '#34d982' : '#fbbf24'
  context.stroke()
  context.font = labelFont
  context.textBaseline = 'middle'
  for (const [index, row] of rows.entries()) {
    const y = 3 + (index + 0.5) * lineHeight
    for (const entry of row) {
      if (entry.x > 0) {
        context.fillStyle = '#c9d3e0'
        context.fillText(' / ', padding + entry.x - separatorWidth, y)
      }
      context.fillStyle = entry.color
      context.fillText(entry.text, padding + entry.x, y)
    }
  }

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return { texture, width, height }
}

function labelBox(x, y, width, height, viewportWidth, viewportHeight) {
  const left = THREE.MathUtils.clamp(x - width / 2, 2, Math.max(2, viewportWidth - width - 2))
  const top = THREE.MathUtils.clamp(y - height / 2, 2, Math.max(2, viewportHeight - height - 2))
  return { left, top, right: left + width, bottom: top + height }
}

function overlapArea(a, b) {
  return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
}

function labelPlacement({ x, y, markerRadius, width, height }, viewportWidth, viewportHeight, occupied) {
  const dx = markerRadius + 4 + width / 2
  const dy = markerRadius + 4 + height / 2
  const positions = [
    [x, y - dy], [x + dx, y], [x, y + dy], [x - dx, y],
    [x + dx, y - dy], [x + dx, y + dy], [x - dx, y + dy], [x - dx, y - dy]
  ]
  let best = null
  let bestOverlap = Infinity
  for (const [centerX, centerY] of positions) {
    const box = labelBox(centerX, centerY, width, height, viewportWidth, viewportHeight)
    const overlap = occupied.reduce((total, other) => total + overlapArea(box, other), 0)
    if (overlap === 0) return box
    if (overlap < bestOverlap) {
      best = box
      bestOverlap = overlap
    }
  }
  return best
}

export function createInspectionRouteLabels(group, badgeRadius) {
  let labels = new Map()
  let dirty = true
  let lastWidth = 0
  let lastHeight = 0
  const lastView = new THREE.Matrix4()
  const lastProjection = new THREE.Matrix4()
  const projected = new THREE.Vector3()
  const viewPosition = new THREE.Vector3()

  function release(label) {
    label.sprite.removeFromParent()
    label.sprite.material.map.dispose()
    label.sprite.material.dispose()
  }

  function update(sites) {
    if (typeof document === 'undefined') return
    const next = new Map()
    for (const [key, site] of sites) {
      const signature = site.entries.map(entry => `${entry.number}${entry.visited ? '+' : '-'}`).join(',')
      let label = labels.get(key)
      if (label?.signature !== signature) {
        if (label) release(label)
        const artwork = labelTexture(site.entries, site.visited)
        if (!artwork) {
          labels.delete(key)
          continue
        }
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
          map: artwork.texture, depthTest: false, depthWrite: false, fog: false, toneMapped: false
        }))
        sprite.name = site.entries.map(entry => `P${entry.number}`).join(' / ')
        sprite.renderOrder = 10
        sprite.frustumCulled = false
        sprite.visible = false
        group.add(sprite)
        label = { signature, sprite, width: artwork.width, height: artwork.height, position: site.position }
        dirty = true
      } else if (!label.position.equals(site.position)) {
        label.position = site.position
        dirty = true
      }
      next.set(key, label)
    }
    for (const [key, label] of labels) {
      if (next.has(key)) continue
      release(label)
      dirty = true
    }
    labels = next
  }

  function layout(camera, width, height) {
    if (!group.visible || !labels.size || !camera || !(width > 0 && height > 0)) return
    camera.updateWorldMatrix(true, false)
    const view = camera.matrixWorldInverse
    const projection = camera.projectionMatrix
    if (!dirty && lastWidth === width && lastHeight === height &&
      lastView.equals(view) && lastProjection.equals(projection)) return
    dirty = false
    lastWidth = width
    lastHeight = height
    lastView.copy(view)
    lastProjection.copy(projection)

    const visible = []
    const occupied = []
    for (const label of labels.values()) {
      const { sprite, position } = label
      projected.copy(position).project(camera)
      const depth = -viewPosition.copy(position).applyMatrix4(view).z
      sprite.visible = depth > 0 && Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1 && Math.abs(projected.z) <= 1
      if (!sprite.visible) continue

      const scale = camera.isPerspectiveCamera ? depth : 1
      const unitsPerPixelX = scale * 2 / (projection.elements[0] * width)
      const unitsPerPixelY = scale * 2 / (projection.elements[5] * height)
      const x = (projected.x + 1) * width / 2
      const y = (1 - projected.y) * height / 2
      const markerRadius = Math.min(46, Math.max(3, badgeRadius / Math.min(unitsPerPixelX, unitsPerPixelY)))
      const margin = markerRadius + 2
      occupied.push({ left: x - margin, top: y - margin, right: x + margin, bottom: y + margin })
      visible.push({ ...label, x, y, z: projected.z, unitsPerPixelX, unitsPerPixelY, markerRadius })
    }

    for (const label of visible) {
      const box = labelPlacement(label, width, height, occupied)
      const { sprite } = label
      // Keep labels readable at the same pixel size as the perspective or orthographic camera zooms.
      sprite.position.set((box.left + box.right) / width - 1, 1 - (box.top + box.bottom) / height, label.z).unproject(camera)
      sprite.scale.set(label.width * label.unitsPerPixelX, label.height * label.unitsPerPixelY, 1)
      occupied.push({ left: box.left - 2, top: box.top - 2, right: box.right + 2, bottom: box.bottom + 2 })
    }
  }

  function dispose() {
    for (const label of labels.values()) release(label)
    labels.clear()
  }

  return { update, layout, dispose }
}
