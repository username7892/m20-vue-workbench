export function rasterCanvas(width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

export function simulatedRasterCanvas(map, structures, palette, clean) {
  if (!structures.length) return null
  const pixelsPerMeter = Math.min(10, 1024 / Math.max(map.width, map.height))
  const width = Math.max(1, Math.ceil(map.width * pixelsPerMeter))
  const height = Math.max(1, Math.ceil(map.height * pixelsPerMeter))
  const texture = rasterCanvas(width, height)
  const context = texture.getContext('2d')
  const floor = context.createLinearGradient(0, 0, width, height)
  floor.addColorStop(0, palette.floorStart)
  floor.addColorStop(1, palette.floorEnd)
  context.fillStyle = floor
  context.fillRect(Math.round(width * .045), Math.round(height * .057), Math.round(width * .911), Math.round(height * .882))

  for (const { x, y, w, h, top, scanTone } of structures) {
    const left = Math.floor(x * pixelsPerMeter)
    const upper = Math.floor(height - (y + h) * pixelsPerMeter)
    const span = Math.ceil(w * pixelsPerMeter)
    const breadth = Math.ceil(h * pixelsPerMeter)
    const shade = Math.round(palette.obstacleBase + Math.min(26, top * 4) + scanTone * 14)
    context.fillStyle = `rgb(${shade - 9} ${shade + 1} ${shade + 12})`
    context.fillRect(left, upper, span, breadth)
    context.fillStyle = palette.obstacleEdge
    context.fillRect(left, upper, span, 1)
    context.fillRect(left, upper, 1, breadth)
  }

  if (!clean) {
    // Sparse returns around the enclosure demonstrate the visual filter.
    context.fillStyle = palette.speckle
    const salt = [...String(map.seed ?? map.id ?? 'scene')].reduce((sum, char) => sum + char.charCodeAt(0), 1)
    for (let index = 0; index < 137; index++) {
      const x = (index * 1751 + salt * 321) % width
      const y = (index * 1069 + salt * 417) % height
      if (x < width * .077 || x > width * .924 || y < height * .11 || y > height * .87) {
        context.fillRect(x, y, index % 6 === 0 ? 2 : 1, 1)
      }
    }
  }
  return texture
}
