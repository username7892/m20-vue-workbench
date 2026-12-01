export function paintOccupancyRaster(canvas, { info, data }, { showUnknown = true } = {}) {
  const { width, height, resolution } = info
  canvas.width = width
  canvas.height = height

  const context = canvas.getContext('2d')
  const image = context.createImageData(width, height)
  const pixels = image.data
  const gridStep = resolution > 0 ? Math.max(6, Math.round(1 / resolution)) : 10

  for (let y = 0; y < height; y++) {
    const gridRow = y % gridStep === 0
    // The occupancy grid starts at the bottom left, while the canvas starts at the top left.
    const sourceRow = y * width
    const imageRow = (height - 1 - y) * width
    for (let x = 0; x < width; x++) {
      const value = data[sourceRow + x]
      const offset = (imageRow + x) * 4
      let shade
      if (value >= 65) shade = 0
      else if (value >= 0 && value < 20) shade = 255
      else if (showUnknown) shade = gridRow || x % gridStep === 0 ? 96 : 136
      else continue
      pixels[offset] = shade
      pixels[offset + 1] = shade
      pixels[offset + 2] = shade
      pixels[offset + 3] = 255
    }
  }
  context.putImageData(image, 0, 0)
}
