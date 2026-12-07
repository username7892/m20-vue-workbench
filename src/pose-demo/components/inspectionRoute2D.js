const pendingLine = '#ee29b5'
const visitedLine = '#16ba59'
const routeOutline = '#191522'

function clampFraction(value) {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
}

function strokeSegments(ctx, segments, color, scale) {
  if (!segments.length) return
  ctx.beginPath()
  for (const [from, to] of segments) {
    ctx.moveTo(from.x, from.y)
    ctx.lineTo(to.x, to.y)
  }
  ctx.strokeStyle = routeOutline
  ctx.lineWidth = 5 / scale
  ctx.stroke()
  ctx.strokeStyle = color
  ctx.lineWidth = 2.8 / scale
  ctx.stroke()
}

function wrapLabels(ctx, labels, maximumWidth) {
  const rows = []
  const separator = ' / '
  const separatorWidth = ctx.measureText(separator).width
  let row = { width: 0, parts: [] }
  for (const label of labels) {
    const width = ctx.measureText(label.text).width
    if (row.parts.length && row.width + separatorWidth + width > maximumWidth) {
      rows.push(row)
      row = { width: 0, parts: [] }
    }
    if (row.parts.length) {
      row.parts.push({ text: separator, offset: row.width, color: '#d7d5e2' })
      row.width += separatorWidth
    }
    row.parts.push({ ...label, offset: row.width })
    row.width += width
  }
  rows.push(row)
  return rows
}

function overlapArea(a, b) {
  const width = Math.min(a.right, b.right) - Math.max(a.left, b.left)
  const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
  return Math.max(0, width) * Math.max(0, height)
}

function drawMarkerLabels(ctx, markers, scale, radius) {
  ctx.font = `700 ${11 / scale}px ui-monospace, monospace`
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  const transform = ctx.getTransform()
  const viewport = {
    left: -transform.e / scale,
    right: (ctx.canvas.width - transform.e) / scale,
    top: -transform.f / scale,
    bottom: (ctx.canvas.height - transform.f) / scale
  }
  const markerPadding = radius + 1 / scale
  const labelMargin = 4 / scale
  const textPadding = 2 / scale
  const labelGap = 10 / scale
  const rowHeight = 13 / scale
  const visibleMarkers = []
  const occupied = []
  for (const marker of markers.values()) {
    const { x, y } = marker.pixel
    const bounds = { left: x - markerPadding, right: x + markerPadding, top: y - markerPadding, bottom: y + markerPadding }
    if (overlapArea(viewport, bounds) > 0) {
      visibleMarkers.push(marker)
      occupied.push(bounds)
    }
  }

  for (const { pixel: { x, y }, labels } of visibleMarkers) {
    const rows = wrapLabels(ctx, labels, Math.min(136, ctx.canvas.width - 12) / scale)
    const textWidth = Math.max(...rows.map(row => row.width))
    const rowOffset = (rows.length - 1) * rowHeight / 2
    const halfHeight = rowOffset + 5.5 / scale + textPadding
    const centeredX = x - textWidth / 2
    const leftX = x - labelGap - textWidth
    const rightX = x + labelGap
    const topY = y - labelGap - halfHeight
    const bottomY = y + labelGap + halfHeight
    const positions = [
      [rightX, y], [leftX, y], [centeredX, topY], [centeredX, bottomY],
      [rightX, topY], [leftX, topY], [rightX, bottomY], [leftX, bottomY]
    ]
    let position
    let leastOverlap = Infinity
    for (const [candidateX, candidateY] of positions) {
      const labelX = Math.max(viewport.left + labelMargin + textPadding, Math.min(candidateX, viewport.right - labelMargin - textWidth - textPadding))
      const labelY = Math.max(viewport.top + labelMargin + halfHeight, Math.min(candidateY, viewport.bottom - labelMargin - halfHeight))
      const bounds = {
        x: labelX, y: labelY,
        left: labelX - textPadding, right: labelX + textWidth + textPadding,
        top: labelY - halfHeight, bottom: labelY + halfHeight
      }
      const totalOverlap = occupied.reduce((area, existing) => area + overlapArea(bounds, existing), 0)
      if (totalOverlap < leastOverlap) {
        position = bounds
        leastOverlap = totalOverlap
      }
      if (totalOverlap === 0) break
    }
    occupied.push(position)

    ctx.strokeStyle = routeOutline
    ctx.lineWidth = 3.4 / scale
    rows.forEach((row, index) => {
      const textY = position.y - rowOffset + index * rowHeight
      for (const { text, offset, color } of row.parts) {
        const textX = position.x + offset
        ctx.fillStyle = color
        ctx.strokeText(text, textX, textY)
        ctx.fillText(text, textX, textY)
      }
    })
  }
}

function drawMarkers(ctx, markers, scale, compact) {
  const radius = (compact ? 3 : 5.5) / scale
  if (!compact) drawMarkerLabels(ctx, markers, scale, radius)
  ctx.lineWidth = (compact ? 1 : 2) / scale
  for (const { pixel, visited } of markers.values()) {
    const { x, y } = pixel
    ctx.fillStyle = visited ? '#34d982' : '#fbbf24'
    ctx.strokeStyle = visited ? '#127340' : '#1a140e'
    ctx.beginPath()
    ctx.moveTo(x, y - radius)
    ctx.lineTo(x + radius, y)
    ctx.lineTo(x, y + radius)
    ctx.lineTo(x - radius, y)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  }
}

export function drawInspectionRoute2D(ctx, inspectionRoute, worldToPixel, scale, { showPath = true, showPoints = true, compact = false } = {}) {
  const points = inspectionRoute?.points
  if ((!showPath && !showPoints) || !Array.isArray(points) || !points.length || !Number.isFinite(scale) || scale <= 0) return

  const progress = inspectionRoute.progress
  const visitedPoints = Array.isArray(progress?.visitedPoints) ? progress.visitedPoints : null
  const segmentFractions = Array.isArray(progress?.segmentFractions) ? progress.segmentFractions : null
  const completed = Number.isFinite(progress?.completedPoints)
    ? Math.min(points.length, Math.max(0, Math.trunc(progress.completedPoints)))
    : 0
  const markers = new Map()
  const projected = points.map((point, index) => {
    if (!Number.isFinite(point?.x) || !Number.isFinite(point.y)) return null
    const pixel = worldToPixel(point.x, point.y)
    if (!Number.isFinite(pixel?.x) || !Number.isFinite(pixel.y)) return null
    if (showPoints) {
      const key = `${point.x},${point.y}`
      const marker = markers.get(key) ?? { pixel, labels: [], visited: false }
      const visited = visitedPoints ? visitedPoints[index] === true : index < completed
      marker.labels.push({ text: `P${index + 1}`, color: visited ? '#aaf5be' : '#ffe597' })
      marker.visited ||= visited
      markers.set(key, marker)
    }
    return pixel
  })

  ctx.save()
  ctx.setLineDash([])
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (showPath) {
    const pendingSegments = []
    const visitedSegments = []
    const activeFraction = clampFraction(progress?.segmentFraction)
    for (let index = 1; index < projected.length; index++) {
      const from = projected[index - 1]
      const to = projected[index]
      if (!from || !to || (from.x === to.x && from.y === to.y)) continue

      let fraction = 0
      if (segmentFractions) fraction = clampFraction(segmentFractions[index])
      else if (index < completed) fraction = 1
      else if (index === completed) fraction = activeFraction

      if (fraction === 0) {
        pendingSegments.push([from, to])
      } else if (fraction === 1) {
        visitedSegments.push([from, to])
      } else {
        const split = { x: from.x + (to.x - from.x) * fraction, y: from.y + (to.y - from.y) * fraction }
        visitedSegments.push([from, split])
        pendingSegments.push([split, to])
      }
    }
    // Visited segments remain visible when a later lap reuses the same line.
    strokeSegments(ctx, pendingSegments, pendingLine, scale)
    strokeSegments(ctx, visitedSegments, visitedLine, scale)
  }
  if (showPoints) drawMarkers(ctx, markers, scale, compact)
  ctx.restore()
}
