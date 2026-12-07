import type { VideoSource } from './video'
import { DETECTION_CONTROL_URL } from './detectionSource'

export interface PreviewState { ready: boolean; message: string; charging?: boolean }
export function needsDetectionPreview(source?: VideoSource) {
  return source?.id === 'detected:front' || source?.id === 'detected:edgeFront'
}

/** Each player owns only its expiring preview lease; task control stays on /enabled. */
export function startDetectionPreview(onState: (state: PreviewState) => void) {
  const token = `viewer-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  let stopped = false, pending = false
  const request = async (enabled: boolean) => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 7000)
    try {
      const response = await fetch(`${DETECTION_CONTROL_URL}/preview`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, enabled }), signal: controller.signal, keepalive: !enabled,
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return await response.json() as { ready?: boolean; charging?: boolean; message?: string }
    } finally { clearTimeout(timeout) }
  }
  const releaseRequest = () => { void request(false).catch(() => {}) }
  async function renew() {
    if (stopped || pending) return
    pending = true
    try {
      const result = await request(true)
      if (stopped) releaseRequest() // Close may have raced an outstanding acquisition.
      else if (result.charging === true) onState({ ready: false, charging: true, message: '充电中，不进行识别' })
      else onState({ ready: result.ready === true, message: result.ready ? '' : result.message || '正在加载检测模型，请稍候…' })
    } catch {
      if (!stopped) onState({ ready: false, message: '检测预览连接失败，正在重试；巡检识别独立运行。' })
    } finally { pending = false }
  }
  const timer = setInterval(() => { void renew() }, 5000)
  const release = () => {
    if (stopped) return
    stopped = true
    clearInterval(timer)
    window.removeEventListener('pagehide', release)
    releaseRequest()
  }
  window.addEventListener('pagehide', release)
  void renew()
  return { release, refresh: () => { void renew() } }
}
