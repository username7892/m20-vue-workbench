import type { Resource } from './polling'
import type { Health, Robot } from './types'
import { deviceTime, deviceTimeText, futureTolerance, snapshotLifetime } from './deviceTime'

type Reading = Pick<Resource<unknown>, 'error' | 'stale' | 'loading' | 'updatedAt' | 'data'>

export function unconfigured(resource: Reading) {
  return resource.error === 'HTTP 503：M20 后端未配置'
}

export function httpCode(resource: Reading) {
  return /^(?:读卡数据不可用 · )?(HTTP [45]\d{2})(?:：|$)/.exec(resource.error)?.[1] || ''
}

// Do not echo error bodies. The proxy and device may include credentials, names or identifiers.
export function readingIssue(resource: Reading, now: number, maxAge = snapshotLifetime): string {
  if (resource.error) {
    const code = httpCode(resource)
    if (code === 'HTTP 401') return '登录已失效'
    if (code === 'HTTP 403') return '无权查看'
    if (code) return '读取失败'
    if (resource.error.startsWith('请求超时') || resource.error === '读卡数据不可用 · 读取超时') return '读取超时'
    if (resource.error.includes('有效 JSON') || resource.error.includes('数据格式')) return '响应格式异常'
    return '网络异常'
  }
  if (resource.loading) return '正在读取'
  if (resource.stale || !resource.updatedAt || now - resource.updatedAt >= maxAge) return '页面未及时更新'
  if (resource.updatedAt > now + futureTolerance) return '时间待核对'
  if (resource.data == null) return '未收到数据'
  if (typeof resource.data !== 'object' || Array.isArray(resource.data)) return '响应格式异常'
  return ''
}

export function gatewayStatus(resource: Reading & { data: Health | null }, now: number) {
  const issue = readingIssue(resource, now)
  const data = issue ? null : resource.data
  const status = data?.status
  const time = deviceTimeText(data?.time, now)
  const reported = deviceTime(data?.time)
  const timeIssue = time === '时间待核对' ? time : now - reported >= snapshotLifetime ? '服务时间已过期' : ''
  const reason = issue || timeIssue || (status === 'UP' || status === 'DOWN' || status === 'OUT_OF_SERVICE' ? '' : '状态待核对')
  const online = !reason && status === 'UP'
  const label = online ? '网关在线' : !reason ? '网关服务不可用' : resource.loading ? '网关正在读取' : '网关状态未知'
  const mode = data?.mode === 'MOCK' ? '模拟接入' : data?.mode === 'REAL' ? '实机接入模式' : data?.mode === 'GATEWAY' ? '网关模式' : ''
  return { online, label, reason, mode, time, controlDisabled: data?.controlEnabled === false }
}

const codes = new Map([
  ['TIMEOUT', '通信超时'], ['COMMUNICATION', '设备通信异常'],
  ['INVALID_FRAME', '响应帧异常'], ['UNEXPECTED_SOURCE', '响应来源异常'],
])

// Only documented protocol errors and four-digit device codes are public.
function robotError(code: unknown) {
  if (code == null || code === '' || code === '0' || code === '0.0' || code === '0x0000') return ''
  if (typeof code === 'string') {
    const meaning = codes.get(code)
    if (meaning) return meaning + ' · ' + code
    if (/^0x[\da-f]{4}$/i.test(code)) return '设备错误码 ' + code
  }
  return '设备返回异常，错误码待核对'
}

export function deploymentLabel(value: string) {
  return /^[\w-]{1,48}$/.test(value) && !/(token|secret|password|auth|epc|E0F$)/i.test(value) ? value : ''
}

function batteryText(data: Robot, now: number) {
  const value = data.batteryPercent
  if (!Number.isFinite(value) || value < 0 || value > 100) return '电量数据异常'
  if (value !== 0) return value + '%'
  // The adapter may return a placeholder zero when no battery measurement exists.
  const batteries = 'batteries' in data ? data.batteries : undefined
  const confirmed = Array.isArray(batteries) && batteries.some(b => {
    const time = deviceTime(b?.observedAt)
    return b?.percent === 0 && time <= now + futureTolerance && now - time < snapshotLifetime
  })
  return confirmed ? '0%' : '服务返回 0%，有效性待核对'
}

export function robotStatus(resource: Reading & { data: Robot | null }, now: number) {
  const issue = readingIssue(resource, now)
  const data = issue ? null : resource.data
  const time = deviceTime(data?.observedAt)
  const timeText = deviceTimeText(data?.observedAt, now)
  const old = now - time >= snapshotLifetime
  const timely = !old && Number.isFinite(time) && time <= now + futureTolerance
  const unreachable = data?.reachable === false
  const valid = !!data && data.reachable === true && data.stale === false && timely
  let label = '机器人状态未知'
  let reason = issue
  if (data) {
    if (typeof data.reachable !== 'boolean') reason = '可达性待核对'
    else if (unreachable) {
      label = timely ? '机器人本次检查不可达' : '上次报告不可达，当前待核对'
      reason = '设备读数已失效'
    } else if (!timely || data.stale !== false) {
      label = timeText === '未提供' ? '服务报告可达，时间未提供' : '机器人当前可达性待核对'
      reason = old || data.stale === true ? '设备读数已过期'
        : data.stale !== false ? '读数有效性待核对' : ''
    } else {
      label = '机器人可达'
    }
  }

  const ready = (value: unknown) => !valid ? '无法判断' : value === true ? '就绪' : value === false ? '未就绪' : '未知'
  const battery = valid ? batteryText(data!, now) : '—'
  // A stale response can describe an earlier measurement but cannot renew its timestamp.
  const previous = data?.reachable === true && (old || data.stale === true) && Number.isFinite(time)
    && time <= now + futureTolerance && data.batteryPercent > 0 && data.batteryPercent <= 100
    && Number.isFinite(data.batteryPercent) ? data.batteryPercent + '%' : ''
  return {
    label, valid, reason, error: robotError(data?.errorCode),
    timeText, timeLabel: unreachable ? '检查时间' : '状态上报时间',
    location: ready(data?.localizationReady), navigation: ready(data?.navigationReady),
    battery, previous, time, currentBattery: valid && battery.endsWith('%') ? battery : '',
  }
}
