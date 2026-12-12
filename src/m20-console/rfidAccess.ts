import { reactive } from 'vue'
import { HttpError, request } from './api'
import { createResource } from './polling'
import { isAccount, type Account } from './personnel'
import { latestRfidTags, rfidReport } from './rfidLatest'
import { deviceTime } from './deviceTime'
import type { Rfid } from './types'

type Report = ReturnType<typeof rfidReport>
export type RfidDetail = { rows: Report['rows']; canBind: boolean }
type Identity = { username?: string | null; notice: string }
type Receiver = (detail: RfidDetail | null, identity?: Identity) => void

function counts(labels: string[]) {
  const result = new Map<string, number>()
  for (const label of labels) result.set(label, (result.get(label) || 0) + 1)
  return Array.from(result, ([label, count]) => labels.length > 1 ? `${count} ${label}` : label).join(' · ')
}

const timestamp = (value: unknown) => typeof value === 'string' && Number.isFinite(deviceTime(value)) ? new Date(value).toISOString() : null
const missing = (value: unknown) => value == null || value === ''

export type RfidSummary = ReturnType<typeof summary>

// The shared store retains no names, identifiers, raw backend messages or malformed timestamps.
function summary(reading: Rfid, report: Report) {
  const latest = latestRfidTags(reading)
  const labels = new Map(report.rows.map(row => [row.epc, row.status]))
  const noBatchTime = report.rows.every(row => missing(row.receivedAt))
  const invalidBatchTime = !noBatchTime && report.rows.some(row => !timestamp(row.receivedAt))
  const latestAt = report.rows.reduce((time, row) => Math.max(time, deviceTime(row.receivedAt)), -Infinity)
  const { online, status } = reading
  return {
    online,
    status: ['TAG_FOUND','MULTIPLE_TAGS','WAITING','SCANNING','NO_TAG_DETECTED','ERROR'].includes(status) ? status : 'UNKNOWN',
    receivedAt: timestamp(reading.receivedAt), observedAt: timestamp(reading.observedAt),
    invalidReceipt: !missing(reading.receivedAt) && !timestamp(reading.receivedAt),
    invalidCapture: !missing(reading.observedAt) && !timestamp(reading.observedAt),
    noBatchTime, invalidBatchTime, latestAt: Number.isFinite(latestAt) ? latestAt : null,
    validCount: report.rows.filter(row => row.epc).length,
    registrationWarning: latest.some(tag => labels.get(tag.epc!) !== '已登记'),
    latestCount: latest.length, latestStatus: counts(latest.map(tag => labels.get(tag.epc!) || '登记状态未知')),
    count: report.rows.length, registration: counts(report.rows.map(row => row.status)),
    message: report.message, summary: report.summary, incomplete: report.incomplete, skew: report.skew,
    rows: report.rows.map(({ status, receivedAt, observedAt, sharedTime, note, skew }) => ({
      status, receivedAt: timestamp(receivedAt), observedAt: timestamp(observedAt), sharedTime, note, skew,
    })),
  }
}

interface RfidAccount extends Account {
  // A role alone does not establish either RFID permission.
  canReadRfidDetails?: boolean
  canBindRfid?: boolean
}

async function permissions(signal: AbortSignal): Promise<Identity & { read?: boolean; bind?: boolean }> {
  try {
    const user = await request<RfidAccount>('/api/personnel-auth/me', { signal }, 5000)
    if (user && isAccount(user) && user.active !== false) {
      const read = user.canReadRfidDetails === true
      return {
        username: user.username, read,
        bind: read && user.canBindRfid === true && ['ADMIN', 'REGISTRAR'].includes(user.role),
        notice: read ? '' : user.canReadRfidDetails === false ? '无权查看标签明细，仅显示匿名结果' : '未确认明细读取权限，仅显示匿名结果',
      }
    }
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) return { username: null, notice: '未登录，仅显示匿名结果' }
    if (error instanceof HttpError && error.status === 403) return { notice: '无权查看标签明细，仅显示匿名结果' }
  }
  return { notice: '无法核实明细权限，仅显示匿名结果' }
}

export function createRfidAccess() {
  const reading = reactive(createResource<ReturnType<typeof summary>>())
  let receiver: Receiver | undefined
  let current: AbortController | undefined

  function reset() {
    current?.abort()
    receiver?.(null)
    reading.invalidate()
    reading.data = null
    reading.error = ''
    reading.stale = true
  }

  async function refresh() {
    current?.abort()
    const controller = current = new AbortController()
    const { signal } = controller
    // Grant applies only to this response. Never upgrade cached anonymous data.
    receiver?.(null)
    const access = receiver && await permissions(signal)
    if (signal.aborted) return
    if (access) receiver?.(null, { username: access.username, notice: access.notice })
    try {
      const raw = await request<Rfid>('/api/rfid/status', { signal })
      if (signal.aborted) return
      if (!raw || typeof raw.online !== 'boolean' || typeof raw.status !== 'string') throw new Error('数据格式异常')
      const report = rfidReport(raw)
      reading.accept(summary(raw, report))
      if (access?.read) receiver?.({ rows: report.rows, canBind: access.bind === true })
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof HttpError && error.status === 401) receiver?.(null, { username: null, notice: '登录已失效，仅显示匿名结果' })
      if (error instanceof HttpError && error.status === 403) receiver?.(null, { notice: '无权读取读卡上报，仅保留匿名结果' })
      const reason = error instanceof HttpError ? `HTTP ${error.status}`
        : error instanceof Error && error.message.startsWith('请求超时') ? '读取超时'
        : error instanceof Error && (error.message === '数据格式异常' || error.message.includes('有效 JSON')) ? '数据格式异常'
        : '网络异常'
      reading.fail('读卡数据不可用 · ' + reason)
    }
  }

  function observeDetails(receive: Receiver) {
    receiver = receive
    void refresh()
    return () => {
      if (receiver !== receive) return
      current?.abort()
      receive(null)
      receiver = undefined
    }
  }

  return { reading, reset, refresh, observeDetails }
}
