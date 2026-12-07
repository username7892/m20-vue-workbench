import type { MapMetadata } from './types'
export interface Resource<T> {
  data: T | null; error: string; stale: boolean; loading: boolean; updatedAt: number; version: number
  invalidate(): void
  accept(data: T | null, version?: number): void
  fail(error: unknown, version?: number): void
}
export function createResource<T>(): Resource<T> {
  return {
    data: null as T | null, error: '', stale: true, loading: true, updatedAt: 0, version: 0,
    invalidate() { this.version++ },
    accept(data: T | null, version?: number) { if (version !== undefined && version !== this.version) return; this.data = data; this.error = ''; this.stale = false; this.loading = false; this.updatedAt = Date.now() },
    fail(error: unknown, version?: number) { if (version !== undefined && version !== this.version) return; this.error = error instanceof Error ? error.message : String(error); this.stale = true; this.loading = false },
  }
}
export function createPoller(run: () => Promise<void>, delay: number) {
  let stopped = true
  let pending = false
  let timer: ReturnType<typeof setTimeout> | undefined
  async function tick() {
    if (stopped || pending) return
    pending = true
    try { await run() } finally { pending = false; if (!stopped) timer = setTimeout(tick, delay) }
  }
  return { start() { if (!stopped) return; stopped = false; void tick() }, stop() { stopped = true; clearTimeout(timer) } }
}
export function worldToPixel(map: MapMetadata, x: number, y: number) {
  if (![map.width, map.height, map.resolution, map.originX, map.originY, map.originYaw, x, y].every(Number.isFinite) || map.resolution <= 0 || map.width <= 0 || map.height <= 0) return null
  const c = Math.cos(map.originYaw), s = Math.sin(map.originYaw)
  const px = ((x - map.originX) * c + (y - map.originY) * s) / map.resolution
  const py = map.height - (-(x - map.originX) * s + (y - map.originY) * c) / map.resolution
  return px >= 0 && px <= map.width && py >= 0 && py <= map.height ? { x: px, y: py } : null
}
export function safePlayerUrl(url: string, protocol: string, base = location.href): string | null {
  try { const parsed = new URL(url, base); return ['http:', 'https:'].includes(parsed.protocol) && !(protocol === 'https:' && parsed.protocol === 'http:') ? parsed.href : null } catch { return null }
}
