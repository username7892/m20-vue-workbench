const unknown = 0
const free = 1
const occupied = 2

export function archivedCells(map, raster) {
  const { widthCells: width, heightCells: height } = map
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0
    || !(raster instanceof Uint8Array) || raster.length !== width * height) return null

  const cells = new Uint8Array(raster.length)
  const negate = map.negate === true || Number(map.negate) === 1
  const freeLimit = Number(map.freeThresh ?? .196)
  const occupiedLimit = Number(map.occupiedThresh ?? .65)
  for (let index = 0; index < raster.length; index++) {
    const probability = (negate ? raster[index] : 255 - raster[index]) / 255
    cells[index] = probability > occupiedLimit ? occupied : probability < freeLimit ? free : unknown
  }
  return { width, height, cells }
}

function visualCell(grid, index, clean) {
  const { width, height, cells } = grid
  const cell = cells[index]
  if (!clean || cell !== occupied) return cell
  const column = index % width
  const row = Math.floor(index / width)
  let freeNeighbors = 0
  for (let y = Math.max(0, row - 1); y <= Math.min(height - 1, row + 1); y++) {
    for (let x = Math.max(0, column - 1); x <= Math.min(width - 1, column + 1); x++) {
      const neighbor = y * width + x
      if (index === neighbor) continue
      if (cells[neighbor] === occupied) return occupied
      if (cells[neighbor] === free) freeNeighbors++
    }
  }
  return freeNeighbors >= 4 ? free : unknown
}

function rgb(value) {
  const bits = Number.parseInt(value.slice(1), 16)
  return [(bits >> 16) & 255, (bits >> 8) & 255, bits & 255]
}

export function archivedRasterCanvas(grid, palette, clean, transparentUnknown = false) {
  if (!grid) return null
  const canvas = document.createElement('canvas')
  canvas.width = grid.width
  canvas.height = grid.height
  const context = canvas.getContext('2d')
  if (!context) return null
  const image = context.createImageData(grid.width, grid.height)
  const colors = [palette.archivedUnknown, palette.archivedFree, palette.archivedOccupied].map(rgb)
  for (let index = 0; index < grid.cells.length; index++) {
    const cell = visualCell(grid, index, clean)
    if (transparentUnknown && cell === unknown) continue
    const [red, green, blue] = colors[cell]
    image.data[index * 4] = red
    image.data[index * 4 + 1] = green
    image.data[index * 4 + 2] = blue
    image.data[index * 4 + 3] = 255
  }
  context.putImageData(image, 0, 0)
  return canvas
}
