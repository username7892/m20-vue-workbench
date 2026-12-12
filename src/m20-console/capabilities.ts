import type { Resource } from './polling'
import type { PatrolSchedule } from './types'

// A deployment declaration is a UI gate only. The backend remains responsible
// for authorizing each request and serializing conflicting operations.
const backendId = import.meta.env.VITE_M20_BACKEND_ID?.trim() || ''
const deviceId = import.meta.env.VITE_M20_DEVICE_ID?.trim() || ''
const declared = new Set<string>((import.meta.env.VITE_M20_VERIFIED || '').split(',').map((s: string) => s.trim()))
const enabled = (feature: string) => Boolean(backendId && deviceId && declared.has(feature))
export const verified = Object.freeze({
  backendId, deviceId, posture: enabled('posture'), charge: enabled('charge'),
  schedule: enabled('schedule'),
})

const legacyTargets = new Map([
  ['/internal.html', 'diagnostics'], ['/route-tasks.html', 'taskLogs'], ['/#integration', 'integration'],
  ['/#playback', 'playback'], ['/evidence-files.html', 'evidence'],
])
export function legacyAvailable(path: string) {
  const feature = legacyTargets.get(path)
  return !!feature && enabled(feature)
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
