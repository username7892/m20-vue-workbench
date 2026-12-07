/**
 * 检测源控制 (L0 统一预览输入)。
 *
 * 网页 "视频源" 面板选中 "检测叠加 WebRTC" 后出现的 "检测源" 下拉框,
 * 通过 Jetson 上的 HTTP 控制口下发到 ROS /m20/detected_select:
 *   front / rear / lowlight 锁定检测源, auto 释放锁定交回自动仲裁。
 *
 * 巡检平台通过同源代理连接检测服务。
 */
export type DetectedSource = 'auto' | 'front' | 'rear' | 'lowlight'

export interface DetectedSourceState {
  camera: DetectedSource
  mode: 'auto' | 'locked'
  current: string
  reason: string
  taskSourceLocked?: boolean
  updated?: number
}

export const DETECTION_CONTROL_URL = '/api/m20-detection'

const VALID: DetectedSource[] = ['auto', 'front', 'rear', 'lowlight']

function normalize(value: unknown): DetectedSource {
  return VALID.includes(value as DetectedSource) ? (value as DetectedSource) : 'auto'
}

async function call<T>(path: string, init: RequestInit = {}, timeoutMs = 6000): Promise<T> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(`${DETECTION_CONTROL_URL}${path}`, {
      ...init,
      cache: 'no-store',
      signal: controller.signal,
      headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    })
    const text = await response.text()
    let value: { error?: string } | null = null
    try { value = text ? JSON.parse(text) : null } catch { value = null }
    if (!response.ok) throw new Error(value?.error || `HTTP ${response.status}`)
    return value as unknown as T
  } catch (error) {
    if (controller.signal.aborted) throw new Error('检测源控制服务超时，请检查 Jetson 网络')
    if (error instanceof TypeError) throw new Error('检测源控制服务不可达，请检查检测服务配置或网络')
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

export async function readDetectedSource() {
  const state = await call<DetectedSourceState>('/source')
  return { ...state, camera: state?.taskSourceLocked?'front' as DetectedSource:normalize(state?.camera) }
}

export function writeDetectedSource(camera: DetectedSource) {
  return call<{ ok: boolean; camera: DetectedSource }>('/source', { method: 'POST', body: JSON.stringify({ camera }) })
}
