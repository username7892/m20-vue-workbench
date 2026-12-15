// Convert the bounded, already sampled binary PCD from the map reader into the
// legacy little-endian XYZ contract. Never substitute a different map.
export function previewXYZ(data) {
  const header = data.subarray(0, 65536).toString('latin1')
  const end = /^DATA[ \t]+binary[ \t]*\r?\n/m.exec(header)
  if (!end) return null
  const start = end.index + end[0].length
  const rows = header.slice(0, end.index).trim().split(/\r?\n/).map(line => line.trim().split(/\s+/))
  const fields = Object.fromEntries(rows.map(([key, ...values]) => [key, values]))
  const names = fields.FIELDS ?? []
  const sizes = fields.SIZE?.map(Number) ?? []
  const counts = fields.COUNT?.map(Number) ?? names.map(() => 1)
  if (!names.length || names.length !== sizes.length || names.length !== counts.length ||
    names.length !== fields.TYPE?.length || new Set(names).size !== names.length ||
    ![...sizes, ...counts].every(n => Number.isSafeInteger(n) && n > 0 && n <= 4096)) return null
  let stride = 0
  const offsets = sizes.map((size, i) => {
    const offset = stride
    stride += size * counts[i]
    return offset
  })
  const axes = ['x', 'y', 'z'].map(axis => names.indexOf(axis))
  if (!axes.every(i => i >= 0 && fields.TYPE[i] === 'F' && counts[i] === 1 && sizes[i] === 4)) return null
  const points = Number(fields.POINTS?.[0])
  if (!Number.isSafeInteger(points) || points < 1 || stride > 4096 || start + stride * points !== data.length) return null
  const step = Math.ceil(points / 300000)
  const out = Buffer.alloc(Math.ceil(points / step) * 12)
  const [x, y, z] = axes.map(i => offsets[i])
  let written = 0
  for (let pos = start; pos < data.length; pos += stride * step) {
    if (!Number.isFinite(data.readFloatLE(pos + x)) || !Number.isFinite(data.readFloatLE(pos + y)) ||
        !Number.isFinite(data.readFloatLE(pos + z))) continue
    for (const offset of [x, y, z]) {
      out.writeUInt32LE(data.readUInt32LE(pos + offset), written)
      written += 4
    }
  }
  return written ? out.subarray(0, written) : null
}
