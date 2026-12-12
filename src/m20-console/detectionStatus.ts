import { deviceTime, futureTolerance } from './deviceTime'
import type { Resource } from './polling'
import type { DetectionItem, DetectionStreams, HelmetAlert } from './types'

const sources = [
  { id: 'front', label: '前摄' }, { id: 'rear', label: '后摄' }, { id: 'lowlight', label: '微光' },
]
type Source = typeof sources[number]
type Target = { item: DetectionItem; key: string; received: number; source: Source }
type StatusResource = Pick<Resource<DetectionStreams>, 'data' | 'loading' | 'stale' | 'error' | 'updatedAt'>
export type RecentAlert = HelmetAlert & { simultaneous: number; expiresAt: number | null; source: string }

function lifetime(data: DetectionStreams) {
  const seconds = data.ttlSeconds
  return typeof seconds === 'number' && seconds > 0 && Number.isFinite(seconds * 1000) ? seconds * 1000 : null
}

// Validate the same identity and clock fields before displaying or remembering a report.
// Never interpolate arbitrary camera names, IDs or timestamps from the transport into the UI.
function readTargets(data: DetectionStreams, now: number) {
  const targets = new Map<string, Target>()
  let malformed = false, badTime = false, suspectAlert = false
  for (const item of Array.isArray(data.items) ? data.items : []) {
    const source = sources.find(camera => camera.id === item?.camera)
    const received = deviceTime(item?.receivedAt)
    const observed = item?.observedAt == null ? null : deviceTime(item.observedAt)
    if (!source || typeof item.id !== 'string' || !item.id.trim() || typeof item.safetyStatus !== 'string') {
      malformed = true
    } else if (!Number.isFinite(received) || received > now ||
      (observed !== null && (!Number.isFinite(observed) || observed > now + futureTolerance))) {
      badTime = true
    } else {
      const key = JSON.stringify([source.id, item.id, observed, received])
      const previous = targets.get(key)
      if (previous && previous.item.safetyStatus !== item.safetyStatus) malformed = true
      // A duplicate with a contradictory status cannot erase a reported risk.
      if (!previous || item.safetyStatus === 'NO_HELMET') targets.set(key, { item, source, received, key })
      continue
    }
    if (item?.safetyStatus === 'NO_HELMET') suspectAlert = true
  }
  return { targets: [...targets.values()], malformed, badTime, suspectAlert }
}

// The last report is a session reminder, not a count of currently active detections.
// An expired report can still need acknowledgment. Late frames must not replace it.
export function createAlertHistory() {
  let watermark = -Infinity
  const seen = new Set<string>()
  return (snapshot: DetectionStreams | null, now: number): RecentAlert | null => {
    if (!snapshot || !Array.isArray(snapshot.items)) return null
    const events = readTargets(snapshot, now).targets.filter(t =>
      t.item.safetyStatus === 'NO_HELMET' && cameraStatus(snapshot, t.source.id).usable)
    const newest = events.reduce((time, target) => Math.max(time, target.received), -Infinity)
    if (!events.length || newest < watermark) return null
    if (newest > watermark) { watermark = newest; seen.clear() }
    const simultaneous = events.filter(t => t.received === newest)
      .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    const next = simultaneous.find(t => !seen.has(t.key))
    simultaneous.forEach(t => seen.add(t.key))
    if (!next) return null
    const ttl = lifetime(snapshot)
    return {
      item: next.item, key: next.key, source: next.source.label, acknowledged: false,
      simultaneous: simultaneous.length, expiresAt: ttl === null ? null : newest + ttl,
    }
  }
}

function cameraStatus(data: DetectionStreams, id: string) {
  const stopped = data.stoppedCameras
  const ready = data.detectorReady?.[id], armed = data.cameraArmed?.[id]
  if (Array.isArray(stopped) && stopped.includes(id)) return { text: '已停止', usable: false }
  if (armed === false) return { text: '已关闭', usable: false }
  if (ready === false) return { text: '检测端未就绪', usable: false }
  // Older deployments may omit an entire optional gate. A partial gate map, on
  // the other hand, cannot verify the missing camera.
  if ((data.cameraArmed !== undefined && armed !== true) ||
    (data.detectorReady !== undefined && ready !== true) ||
    (stopped !== undefined && !Array.isArray(stopped))) return { text: '状态待核对', usable: false }
  return { text: ready ? '检测端就绪' : '检测端状态未知', usable: true }
}

function snapshotIssue(resource: StatusResource, now: number) {
  const data = resource.data
  if (resource.loading) return '正在读取检测状态'
  if (resource.error) return '检测读取失败'
  if (resource.stale) return '检测数据过期'
  if (!data || typeof data !== 'object' || Array.isArray(data)) return '检测数据异常'
  if (data.enabled === false || data.yoloEnabled === false) return '检测未启用'
  if (data.enabled !== true || (data.yoloEnabled !== undefined && data.yoloEnabled !== true)) return '检测开关待核对'
  const ttl = lifetime(data), updated = deviceTime(data.updatedAt)
  if (!ttl) return '检测有效期待核对'
  if (!Number.isFinite(updated) || updated > now) return '检测时间待核对'
  if (now - updated >= ttl) return '检测数据过期'
  return ''
}

export function evaluateDetections(resource: StatusResource, now: number) {
  // Page clocks tick once per second. A response accepted between two ticks
  // is newer than the last tick, but its source must still not be in the future.
  now = Math.max(now, resource.updatedAt || 0)
  const issue = snapshotIssue(resource, now)
  const data = resource.data
  const cameras = sources.map(camera => ({
    ...camera, ...(!issue && data ? cameraStatus(data, camera.id) : { text: '无法判断', usable: false }),
  }))
  const currentKeys = new Set<string>()
  if (issue || !data) {
    return { status: issue, text: issue + ' · 无法判断', summary: issue, tone: 'unknown', cameras, currentKeys }
  }
  const { targets, malformed, badTime, suspectAlert } = readTargets(data, now)
  const ttl = lifetime(data)!
  const current = targets.filter(t => now - t.received < ttl && cameras.some(c => c.id === t.source.id && c.usable))
  const alerts = current.filter(t => t.item.safetyStatus === 'NO_HELMET')
  alerts.forEach(t => currentKeys.add(t.key))
  const inactive = cameras.filter(c => !c.usable).map(c => c.label + c.text)
  const unverified = suspectAlert || targets.some(t => t.item.safetyStatus === 'NO_HELMET' &&
    now - t.received < ttl && !currentKeys.has(t.key))
  const issues: string[] = []
  if (!Array.isArray(data.items)) issues.push('检测目标数据异常')
  if (malformed) issues.push('部分目标数据不完整')
  if (badTime) issues.push('目标时间待核对')
  if (targets.some(t => now - t.received >= ttl)) issues.push('含已过期目标')
  const status = ['已启用', ...issues].join(' · ')
  if (unverified && !alerts.length) issues.push('未戴帽上报待核对')
  if (data.localizationReady !== true) issues.push('定位未就绪')
  if (current.some(t => !['HELMET', 'NO_HELMET'].includes(t.item.safetyStatus))) issues.push('戴帽状态待核对')
  issues.push(...inactive)
  if (alerts.length) {
    const names = sources.filter(c => alerts.some(t => t.source.id === c.id)).map(c => c.label)
    if (data.detectorReady === undefined && !inactive.length) issues.push('覆盖范围待核对')
    const finding = names.join('、') + '未戴安全帽 ' + alerts.length + ' 个目标'
    const text = [finding, ...issues].join(' · ')
    return { status, text, summary: text, tone: 'danger', cameras, currentKeys }
  }
  if (!current.length && !issues.length) issues.push('暂无有效检测目标')
  const summary = issues.join(' · ')
  return {
    status, cameras, currentKeys, summary, tone: unverified ? 'warning' : summary ? 'unknown' : 'info',
    text: summary || '当前目标已戴帽 · ' + current.length + ' 个',
  }
}
