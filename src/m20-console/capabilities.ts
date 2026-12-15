import type { Resource } from './polling'
import type { PatrolSchedule } from './types'

// A deployment declaration is a UI gate only. The backend remains responsible
// for authorizing each request and serializing conflicting operations.
const features = {
  posture: '姿态操作', charge: '回桩充电', schedule: '周期计划写入',
  diagnostics: '地图诊断', taskLogs: '任务日志', integration: '设备诊断',
  playback: '回放', evidence: '证据归档',
}

function publicLabel(value?: string) {
  const label = value?.trim() || ''
  return /^[\w][\w.+-]{0,47}$/.test(label) && !/(token|secret|password|auth|epc|E0F$)/i.test(label) ? label : ''
}

export function deploymentInfo(backend?: string, device?: string, list = '', backendVersion?: string, deviceVersion?: string) {
  const backendId = publicLabel(backend)
  const deviceId = publicLabel(device)
  const declared = new Set(list.split(',').map(s => s.trim()).filter(Boolean))
  const missing = [!backendId && '后端标识', !deviceId && '设备标识'].filter(Boolean).join('和')
  const enabled = (feature: string) => !missing && Object.hasOwn(features, feature) && declared.has(feature)
  return {
    backendId, deviceId, backendVersion: publicLabel(backendVersion), deviceVersion: publicLabel(deviceVersion),
    missing, enabled,
    unknown: [...declared].some(key => !Object.hasOwn(features, key)),
    capabilities: Object.entries(features).map(([key, name]) => ({ key, name, enabled: enabled(key), declared: declared.has(key) })),
  }
}

export const deployment = deploymentInfo(
  import.meta.env.VITE_M20_BACKEND_ID, import.meta.env.VITE_M20_DEVICE_ID, import.meta.env.VITE_M20_VERIFIED,
  import.meta.env.VITE_M20_BACKEND_VERSION, import.meta.env.VITE_M20_DEVICE_VERSION,
)
export const verified = Object.freeze({
  backendId: deployment.backendId, deviceId: deployment.deviceId,
  posture: deployment.enabled('posture'), charge: deployment.enabled('charge'), schedule: deployment.enabled('schedule'),
})

const legacyTargets = new Map([
  ['/internal.html', 'diagnostics'], ['/route-tasks.html', 'taskLogs'], ['/#integration', 'integration'],
  ['/#playback', 'playback'], ['/evidence-files.html', 'evidence'],
])
export function legacyAvailable(path: string) {
  const feature = legacyTargets.get(path)
  return !!feature && deployment.enabled(feature)
}

const states = new Set(['UNCONFIGURED', 'DISABLED', 'READY', 'STARTING', 'STOPPING', 'RUNNING', 'WAITING', 'WAITING_MANUAL', 'PAUSED'])
export function scheduleReadBlock(schedule?: Resource<PatrolSchedule>) {
  const value = schedule?.data
  if (!schedule || schedule.stale || schedule.loading || schedule.error || !schedule.updatedAt
    || Date.now() - schedule.updatedAt >= 15000 || !value) return '周期计划状态未知或已过期，请先核对周期巡检'
  if (typeof value.enabled !== 'boolean' || !states.has(value.state)
    || (value.enabled && (!value.routeId || !Number.isSafeInteger(value.routeVersion)
      || !Number.isFinite(value.intervalSeconds) || value.intervalSeconds <= 0
      || ['UNCONFIGURED', 'DISABLED'].includes(value.state)))
    || (!value.enabled && ['READY', 'RUNNING', 'WAITING', 'WAITING_MANUAL'].includes(value.state))) {
    return '周期计划状态不完整或相互矛盾，请先核对周期巡检'
  }
  return ''
}
