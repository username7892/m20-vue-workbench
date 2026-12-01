import { computed, onScopeDispose, shallowRef, watch } from 'vue'

const root = '/local-maps'
const rasterFile = 'grid.u8'
const cloudFile = 'cloud.xyzf32'
const xyzStride = 3 * Float32Array.BYTES_PER_ELEMENT
const littleEndian = new Uint8Array(Uint16Array.of(1).buffer)[0] === 1

function toArchivedMap(entry) {
  if (!entry || typeof entry !== 'object') return null
  const {
    id, label, widthCells, heightCells, resolution, originX, originY, originYaw, cloudPoints,
    raster = rasterFile, cloud = cloudFile, negate = 0, occupiedThresh = 0.65, freeThresh = 0.196,
  } = entry
  if (typeof id !== 'string' || !id.trim() || id === '.' || id === '..' || /[/\\\x00-\x1f\x7f]/.test(id)) return null
  if (raster !== rasterFile || cloud !== cloudFile) return null
  if (!Number.isSafeInteger(widthCells) || widthCells <= 0 || !Number.isSafeInteger(heightCells) || heightCells <= 0) return null
  if (!Number.isSafeInteger(cloudPoints) || cloudPoints < 0) return null
  if (!Number.isSafeInteger(widthCells * heightCells) || !Number.isSafeInteger(cloudPoints * xyzStride)) return null
  if (!Number.isFinite(resolution) || resolution <= 0 || ![originX, originY, originYaw].every(Number.isFinite)) return null
  if (![0, 1, false, true].includes(negate)) return null
  if (![freeThresh, occupiedThresh].every(value => Number.isFinite(value) && value >= 0 && value <= 1) || freeThresh >= occupiedThresh) return null
  const width = widthCells * resolution
  const height = heightCells * resolution
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null

  return {
    id,
    label: typeof label === 'string' && label.trim() ? label : id,
    archived: true,
    width, height, widthCells, heightCells, resolution, originX, originY, originYaw,
    cloudPoints, raster, cloud, negate: Number(negate), occupiedThresh, freeThresh,
  }
}

function isHtml(response) {
  return response.headers.get('content-type')?.toLowerCase().includes('text/html')
}

async function fetchCatalog(signal) {
  const response = await fetch(`${root}/catalog.json`, { signal, cache: 'no-store' })
  if ([204, 404, 410].includes(response.status) || isHtml(response)) return []
  if (!response.ok) throw new Error(`Map catalog returned ${response.status}`)
  const text = (await response.text()).trim()
  if (!text || text.startsWith('<')) return []
  const entries = JSON.parse(text)
  if (!Array.isArray(entries)) throw new Error('Map catalog must be an array')

  const seen = new Set()
  const maps = []
  for (const entry of entries) {
    const map = toArchivedMap(entry)
    if (!map || seen.has(map.id)) continue
    seen.add(map.id)
    maps.push(map)
  }
  return maps
}

function readXyz(buffer) {
  if (littleEndian) return new Float32Array(buffer)
  const view = new DataView(buffer)
  const xyz = new Float32Array(buffer.byteLength / Float32Array.BYTES_PER_ELEMENT)
  for (let index = 0; index < xyz.length; index++) xyz[index] = view.getFloat32(index * 4, true)
  return xyz
}

async function fetchAsset(map, kind, signal) {
  const response = await fetch(`${root}/${encodeURIComponent(map.id)}/${map[kind]}`, { signal, cache: 'no-store' })
  if (!response.ok || isHtml(response)) throw new Error(`Map ${kind} is unavailable`)
  const buffer = await response.arrayBuffer()
  const bytes = kind === 'raster' ? map.widthCells * map.heightCells : map.cloudPoints * xyzStride
  if (buffer.byteLength !== bytes) throw new Error(`Unexpected map ${kind} file size`)
  return kind === 'raster' ? new Uint8Array(buffer) : readXyz(buffer)
}

export function useLocalMapAssets(map, view, { loadCatalog = true } = {}) {
  const archivedMaps = shallowRef([])
  const catalogStatus = shallowRef(loadCatalog ? 'loading' : 'idle')
  const cache = new Map()

  if (loadCatalog) {
    const catalog = new AbortController()
    fetchCatalog(catalog.signal).then(entries => {
      if (catalog.signal.aborted) return
      archivedMaps.value = entries
      catalogStatus.value = 'ready'
    }).catch(() => {
      if (!catalog.signal.aborted) catalogStatus.value = 'error'
    })
    onScopeDispose(() => catalog.abort())
  }

  const selected = computed(() => map.value?.archived === true ? toArchivedMap(map.value) : null)
  const selectionKey = computed(() => {
    const item = selected.value
    return item ? JSON.stringify([item.id, item.widthCells, item.heightCells, item.cloudPoints]) : null
  })

  function touch(key, entry) {
    cache.delete(key)
    cache.set(key, entry)
    if (cache.size > 3) cache.delete(cache.keys().next().value)
  }

  function useAsset(kind, targetKey) {
    const state = shallowRef(null)
    watch(targetKey, (key, _previous, invalidate) => {
      if (!key) { state.value = null; return }
      const cached = cache.get(key)
      if (cached?.[kind]) {
        touch(key, cached)
        state.value = { key, status: 'ready', data: cached[kind] }
        return
      }

      const request = new AbortController()
      invalidate(() => request.abort())
      state.value = { key, status: 'loading' }
      fetchAsset(selected.value, kind, request.signal).then(data => {
        if (request.signal.aborted || targetKey.value !== key) return
        touch(key, { ...cache.get(key), [kind]: data })
        state.value = { key, status: 'ready', data }
      }).catch(() => {
        if (request.signal.aborted || targetKey.value !== key) return
        state.value = { key, status: 'error' }
      })
    }, { immediate: true })

    const current = computed(() => state.value?.key === targetKey.value ? state.value : null)
    return {
      data: computed(() => current.value?.data ?? null),
      status: computed(() => current.value?.status ?? (targetKey.value ? 'loading' : 'idle')),
    }
  }

  const raster = useAsset('raster', selectionKey)
  const cloud = useAsset('cloud', computed(() => view.value === 'scene' ? selectionKey.value : null))
  return { archivedMaps, raster: raster.data, points: cloud.data, rasterStatus: raster.status, cloudStatus: cloud.status, catalogStatus }
}
