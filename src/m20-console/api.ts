import type { Task, TaskAction, TaskMode } from './types'
export class HttpError extends Error { constructor(public status: number, message: string) { super(message) } }
export function requestId() { return `${Date.now().toString(36)}-${Array.from(crypto.getRandomValues(new Uint32Array(4)), part => part.toString(16)).join('-')}` }

// Production always uses same-origin /api. VITE_API_TARGET is a dev-server setting only.
export async function request<T = unknown>(path: string, init: RequestInit = {}, timeoutMs = 12000): Promise<T | null> {
  const headers = new Headers(init.headers)
  if (init.body) headers.set('Content-Type', 'application/json')
  headers.set('Accept', 'application/json')
  const controller = new AbortController()
  const relay = () => controller.abort()
  init.signal?.addEventListener('abort', relay, { once: true })
  if (init.signal?.aborted) controller.abort()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(path, { ...init, headers, cache: 'no-store', signal: controller.signal })
    if (response.status === 204) return null
    const text = await response.text()
    let value: unknown
    try { value = text ? JSON.parse(text) : null } catch {
      if (response.ok) throw new Error('服务器响应不是有效 JSON，请检查 API 代理配置')
      value = text
    }
    if (!response.ok) {
      const data = value as { message?: string; detail?: string; reason?: string; error?: string } | null
      const reason = typeof value === 'string' ? value : data?.message || data?.detail || data?.reason || data?.error || response.statusText
      throw new HttpError(response.status, `HTTP ${response.status}：${reason || '请求失败'}`)
    }
    return value as T | null
  } catch (error) {
    if (controller.signal.aborted) throw new Error(init.signal?.aborted ? '请求已取消' : '请求超时，结果未知；请刷新状态后再决定是否重试')
    throw error
  } finally {
    clearTimeout(timeout)
    init.signal?.removeEventListener('abort', relay)
  }
}

export function taskRequest(routeId: string, mode: TaskMode, autonomousPatrol: boolean,
  version: { mapKey: string; routeVersion: number; dockCoordinateRevision?: number; dockMapId?: number }) {
  if (!routeId || !version.mapKey || !Number.isSafeInteger(version.routeVersion)) throw new Error('缺少路线或地图版本')
  return {
    routeId, mode, siteConfirmed: true, autonomousPatrol: mode === 'PATROL' && autonomousPatrol,
    workflowVersion: 3, routeVersion: version.routeVersion, dockMapKey: version.mapKey,
    dockCoordinateRevision: version.dockCoordinateRevision, dockMapId: version.dockMapId,
  }
}

export function startTask(body: ReturnType<typeof taskRequest>, key: string) {
  return request<Task>('/api/tasks', {
    method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify(body),
  }, 75000)
}

export function taskAction(id: string, action: TaskAction, key: string) {
  return request<Task>(`/api/tasks/${encodeURIComponent(id)}/${action}`, { method: 'POST', headers: { 'Idempotency-Key': key } }, 75000)
}

// ---- 巡检录制 (GOS 本地 ffmpeg, -c copy 录 MediaMTX 的 camera-front) ----
export interface RecordStatus {
  recording: boolean
  path: string
  name: string
  /** 录制中为已写字节数; 未录制为 -1 */
  size: number
  raw: string
}

export interface RecordFile {
  name: string
  path: string
  /** 人类可读大小, 如 "2.5M" */
  size: string
}

export function recordStatus() {
  return request<RecordStatus>('/api/record/status', { method: 'GET' }, 15000)
}

export function recordStart() {
  return request<RecordStatus>('/api/record/start', { method: 'POST' }, 40000)
}

export function recordStop() {
  return request<RecordStatus>('/api/record/stop', { method: 'POST' }, 40000)
}

export function recordFiles() {
  return request<RecordFile[]>('/api/record/files', { method: 'GET' }, 15000)
}

/** 触发回传(异步), 成功后 GOS 本地文件被删除 */
export function recordSync() {
  return request<{ started: boolean }>('/api/record/sync', { method: 'POST' }, 15000)
}
