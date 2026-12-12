import type { Resource } from './polling'
import type { RfidSummary } from './rfidAccess'
import type { RfidConnection } from './rfidFeedback'
import { readingIssue } from './deviceDiagnostics'
import { deviceTime, deviceTimeText, futureTolerance } from './deviceTime'

const jobLabels = new Map([
  ['QUEUED', '等待扫描'], ['SCANNING', '正在扫描'], ['RUNNING', '正在扫描'],
  ['COMPLETED', '扫描已完成'], ['TIMEOUT', '扫描超时'],
])
function scanText(data: RfidConnection | null, now: number) {
  if (!data) return ''
  const job = data.job
  if (job === null) return '当前无扫描任务'
  if (!job || typeof job.id !== 'string' || !job.id.trim() ||
      typeof job.deviceId !== 'string' || !job.deviceId.trim() ||
      (data.deviceId != null && data.deviceId !== job.deviceId) ||
      !Number.isFinite(deviceTime(job.expiresAt)) ||
      (deviceTime(job.expiresAt) <= now && !['COMPLETED', 'TIMEOUT'].includes(job.state))) {
    return '扫描状态待核对'
  }
  return jobLabels.get(job.state) || '扫描状态待核对'
}

const join = (...parts: string[]) => parts.filter(Boolean).join(' · ')

// Current report counts include every returned row. The footer only reports distinct
// E0F tags from the most recent verifiable batch. These scopes cannot be interchanged.
function reportText(data: RfidSummary | null, issue: string, now: number) {
  if (!data) {
    const label = issue === '正在读取' ? '正在读取' : issue === '页面未及时更新' ? '读卡数据过期' : '读卡上报不可用'
    return { report: join(label, label === issue ? '' : issue), latest: label, notice: label, timing: '', timingWarning: false }
  }
  const received = data.invalidReceipt ? '时间待核对' : deviceTimeText(data.receivedAt, now)
  const observed = data.invalidCapture ? '时间待核对' : deviceTimeText(data.observedAt, now)
  const futureBatch = data.latestAt != null && data.latestAt > now + futureTolerance
  const invalidTime = received === '时间待核对' || observed === '时间待核对' || futureBatch || data.invalidBatchTime
  const timingNotice = data.skew ? '设备时间偏差或上传延迟' : invalidTime ? '读卡时间待核对' : ''
  const timing = join('服务端接收 ' + received, '设备采集 ' + observed, timingNotice)
  const expired = !data.online && (data.count || data.receivedAt) ? '上次读数已过期' : ''
  let report = data.message
  let latest = data.message
  let notice = ''
  if (data.status === 'TAG_FOUND' || data.status === 'MULTIPLE_TAGS') {
    report = data.count ? '本次返回 ' + data.count + ' 条' : data.message
    if (data.validCount < data.count) {
      report += '，可核实 ' + data.validCount + ' 条，' + (data.count - data.validCount) + ' 条待核对'
    }
    if (data.incomplete || data.invalidBatchTime || futureBatch || data.invalidReceipt) {
      latest = notice = data.noBatchTime || data.invalidBatchTime || futureBatch ? 'E0F 数量待核对' : '最新批次 E0F 数量待核对'
      report = join(report, latest)
    } else if (data.noBatchTime) {
      latest = notice = '批次时间未提供'
      report = join(report, '本次返回中 E0F 去重 ' + data.latestCount + ' 个', latest)
    } else {
      latest = join('最新批次', 'E0F 去重 ' + data.latestCount + ' 个', data.latestStatus)
      if (data.registrationWarning) notice = data.latestStatus
    }
  } else if (data.status === 'WAITING' && !data.incomplete) {
    latest = report = '等待读数'
  } else if (data.status === 'ERROR') {
    latest = report = notice = '读取异常'
  } else if (data.status === 'UNKNOWN' || data.incomplete) {
    notice = '读卡上报待核对'
  }
  return {
    report: join(expired, report), latest: join(expired, latest),
    notice: join(expired, notice, timingNotice), timing, timingWarning: !!timingNotice,
  }
}

export function rfidDiagnostics(report: Resource<RfidSummary>, scanner: Resource<RfidConnection>, now: number) {
  const scannerIssue = readingIssue(scanner, now)
  const data = scannerIssue ? null : scanner.data
  const online = typeof data?.online === 'boolean' ? data.online : null
  const link = online === null ? '手持机连接未知' : online ? '手持机在线' : '手持机离线'
  const scan = scanText(data, now)
  const heartbeat = deviceTimeText(data?.lastSeenAt, now)
  const reportIssue = readingIssue(report, now)
  const reading = reportIssue ? null : report.data
  const result = reportText(reading, reportIssue, now)
  const brief = join(online ? '' : link, scan === '扫描状态待核对' || scan === '扫描超时' ? scan : '',
    heartbeat === '时间待核对' ? '心跳时间待核对' : '', result.notice)
  return {
    ...result, online, link, scan, heartbeat, connection: join(link, scan), scannerIssue,
    registration: reading && (reading.status === 'TAG_FOUND' || reading.status === 'MULTIPLE_TAGS') ? reading.registration : '',
    error: reading?.status === 'ERROR', warning: !!brief, brief,
  }
}
