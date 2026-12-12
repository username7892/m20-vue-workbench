import { shallowRef, watch } from 'vue'
import { HttpError, request, requestId } from './api'
import type { Resource } from './polling'
import type { RfidConnection } from './rfidFeedback'
import type { Health, Robot, Task } from './types'

export type SettingsKind = 'rfid' | 'detection' | 'scan'
type ScanJob = NonNullable<RfidConnection['job']>
type ScanReceipt = { requestId: string; job: ScanJob; awaitingRead: boolean }
type Evidence = { requestId: string; version: number; time: number; signature: string }
const storageKey = 'm20-v2-settings-pending'
const validity = 15_000
const endpoints = { scan: '/api/rfid/scans', rfid: '/api/rfid/auto-scan', detection: '/api/detections/armed' }

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function nonempty(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim()
}
function gates(value: unknown) {
  if (!record(value)) return null
  const { front, rear, lowlight } = value
  return typeof front === 'boolean' && typeof rear === 'boolean' && typeof lowlight === 'boolean'
    ? { front, rear, lowlight } : null
}
// Never spread a server response into a write. Only editable fields belong to the request.
function snapshot(kind: SettingsKind, value: unknown) {
  if (!record(value)) return null
  if (kind === 'rfid') return typeof value.enabled === 'boolean' ? { enabled: value.enabled } : null
  const cameras = gates(value.cameras)
  return typeof value.yolo === 'boolean' && cameras ? { yolo: value.yolo, cameras } : null
}
function validJob(value: unknown): value is ScanJob {
  return record(value) && nonempty(value.id) && nonempty(value.deviceId) && nonempty(value.state)
    && nonempty(value.expiresAt) && Number.isFinite(Date.parse(value.expiresAt))
}
function terminal(job: ScanJob) {
  return job.state === 'COMPLETED' || job.state === 'TIMEOUT'
}
function validConnection(value: unknown): value is RfidConnection {
  return record(value) && typeof value.online === 'boolean'
    && (value.deviceId == null || nonempty(value.deviceId))
    && (value.job === null || (validJob(value.job) && (!value.deviceId || value.deviceId === value.job.deviceId)))
}
function validSettings(kind: SettingsKind, value: unknown) {
  if (kind === 'scan') return validJob(value)
  return record(value) && snapshot(kind, value) !== null
    && (kind === 'rfid' ? typeof value.serverManaged === 'boolean' : !!gates(value.detectorReady))
}
function signature(kind: SettingsKind, value: unknown): string {
  if (kind === 'scan') {
    if (!validConnection(value) || !value.online || (value.job && !terminal(value.job))) return ''
    const job = value.job
    return JSON.stringify([value.deviceId ?? job?.deviceId, job?.id, job?.state, job?.expiresAt])
  }
  if (!record(value) || !validSettings(kind, value)) return ''
  return JSON.stringify([snapshot(kind, value), kind === 'rfid' ? value.serverManaged : gates(value.detectorReady)])
}

function restoreSettings() {
  const operation = { pending: false, uncertain: false, kind: null as SettingsKind | null, error: '', message: '', version: 0,
    requestId: '', deviceId: '', payload: null as unknown, checkedValue: null as unknown }
  try {
    const raw = sessionStorage.getItem(storageKey)
    if (!raw) return operation
    const value = JSON.parse(raw)
    if (['rfid','detection','scan'].includes(value?.kind) && nonempty(value.requestId)) {
      operation.kind = value.kind
      operation.deviceId = nonempty(value.deviceId) ? value.deviceId : ''
      operation.requestId = value.requestId
      operation.payload = value.payload ?? null
      operation.uncertain = true
      operation.version = 1
      operation.error = '上次设置结果未知，请读取对应状态并人工核对。'
      return operation
    }
  } catch { /* Keep the lock when the receipt cannot be read. */ }
  operation.uncertain = true
  operation.error = '上次设置记录不完整，请人工核对。'
  return operation
}
function emptyFeedback() {
  return { error: '', message: '', mismatch: false }
}
export function initialSettingsState() {
  return {
    settingsOperation: restoreSettings(),
    settingsFeedback: { rfid: emptyFeedback(), detection: emptyFeedback(), scan: emptyFeedback() },
    settingsUnauthorizedVersion: 0,
    scanChecking: false,
  }
}

interface Context extends ReturnType<typeof initialSettingsState> {
  busy: boolean
  pendingLaunch: unknown
  now: number
  health: Resource<Health>
  robot: Resource<Robot>
  task: Resource<Task>
  rfidConnection: Resource<RfidConnection>
}

function fresh(resource: Resource<unknown>) {
  return !resource.loading && !resource.stale && !resource.error && resource.updatedAt > 0
    && Date.now() - resource.updatedAt < validity
}
function finished(task: Task | null) {
  return task === null || ['FAILED', 'CANCELED', 'SUCCEEDED'].includes(task.status)
}

export function createSettingsOperations(
  state: Context, inactive: () => boolean, unresolvedControl: () => boolean, refreshFresh: () => Promise<void>,
  resetRfidAccess: () => void,
) {
  const operation = state.settingsOperation
  const connection = state.rfidConnection
  const feedback = state.settingsFeedback
  // Acknowledged scan jobs are independent from the one outstanding write lock.
  // A later successful auto-scan configuration must not end job tracking.
  const receipt = shallowRef<ScanReceipt | null>(null)
  const evidence = shallowRef<Evidence | null>(null)
  const scanEvidence = shallowRef<Evidence | null>(null)
  let checkController: AbortController | undefined
  let accountVersion = 0

  function scanStatus() {
    const accepted = receipt.value
    const uncertain = operation.uncertain && operation.kind === 'scan'
    const pending = operation.pending && operation.kind === 'scan'
    const current = validConnection(connection.data) ? connection.data : null
    const job = accepted?.job ?? current?.job ?? null
    const result = (text: string, waiting = true, needsReview = false) => ({
      text, waiting, needsReview: needsReview || uncertain, job, tracking: !!accepted,
      requestId: accepted?.requestId || (uncertain || pending ? operation.requestId : ''),
    })
    if (pending) return result('正在提交读卡请求')
    if (connection.error) {
      const code = connection.error.match(/^HTTP \d{3}/)?.[0]
      return result('手持机连接读取失败' + (code ? ' · ' + code : '') + '，请刷新读卡状态', true, !!accepted)
    }
    if (!fresh(connection)) return result(connection.loading ? '正在读取手持机状态' : '手持机连接状态待核对，请刷新读卡状态', true, !!accepted)
    if (connection.data?.online === false) return result('手持机离线，请检查连接', true, !!accepted)
    if (!current) return result('扫描任务反馈不完整，请刷新核对', true, !!accepted)
    const expected = accepted?.job.deviceId || (uncertain ? operation.deviceId : '')
    const actual = current.deviceId || current.job?.deviceId
    if (expected && actual && !accepted?.awaitingRead && expected !== actual) {
      return result('当前手持机与原任务设备不符，请核对设备', true, true)
    }
    if (uncertain) {
      if (!job || terminal(job)) {
        const stateText = !job ? '当前未返回扫描任务' : job.state === 'COMPLETED' ? '当前任务已结束' : '当前任务已超时'
        return result(stateText + '，仍需人工核对原读卡请求。')
      }
      if (job.state === 'QUEUED') return result('当前任务排队中，暂不能解除等待')
      if (job.state === 'SCANNING' || job.state === 'RUNNING') return result('正在扫描，暂不能解除等待')
      return result('扫描任务状态未知，请重新核对。')
    }
    if (accepted && !accepted.awaitingRead &&
        (current.job?.id !== accepted.job.id || current.job?.deviceId !== accepted.job.deviceId)) {
      return result('读卡请求已发送，当前任务与已受理任务无法关联，请核对设备与扫描任务', true, true)
    }
    if (!job) return result('等待扫描', false)
    if (accepted?.awaitingRead && terminal(job)) return result('读卡请求已发送，正在核对扫描结果')
    if (!terminal(job) && Date.parse(job.expiresAt) <= Date.now()) return result('任务已到期，尚未核实结束状态，请刷新核对', true, !!accepted)
    switch (job.state) {
      case 'QUEUED': return result('已发送，等待手持机扫描')
      case 'SCANNING':
      case 'RUNNING': return result('正在扫描')
      case 'COMPLETED': return result('扫描任务已结束，请查看最近一次上报', false)
      case 'TIMEOUT': return result('扫描任务已超时，无法据此判断读卡结果', false)
      default: return result('扫描任务状态未知，请刷新核对', true, !!accepted)
    }
  }

  function settingsBlock(kind: SettingsKind) {
    void state.now // Poll ticks also invalidate the form's cached freshness decision.
    if (inactive()) return '当前页面不可操作或停止请求处理中'
    if (unresolvedControl()) return '上次控制或配置结果未知，请先在顶部核对'
    if (operation.uncertain) return '上次设置或扫描结果待核对，请勿重复提交'
    if (state.busy || operation.pending || state.pendingLaunch) return '已有操作处理中，请等待结果'
    if (!fresh(state.health) || state.health.data?.status !== 'UP' || !fresh(state.robot)
        || !state.robot.data?.reachable || state.robot.data.stale) return '连接或机器人状态不可用，请刷新状态'
    if (kind === 'scan') {
      if (state.scanChecking) return '正在核对扫描任务'
      const status = scanStatus()
      return status.waiting || status.tracking ? status.text : ''
    }
    if (!fresh(state.task)) return '任务状态未知，暂不可应用设置'
    return finished(state.task.data) ? '' : '存在活动任务，任务结束后才可修改设置'
  }

  function clearEvidence(kind: SettingsKind) {
    if (kind === 'scan') scanEvidence.value = null
    if (operation.kind !== kind) return
    evidence.value = null
    operation.checkedValue = null
    if (operation.uncertain) operation.message = ''
  }
  function invalidateSettingsChecks() {
    accountVersion++
    checkController?.abort()
    checkController = undefined
    state.scanChecking = false
    if (operation.kind) clearEvidence(operation.kind)
    if (operation.uncertain) operation.version++
    scanEvidence.value = null
  }
  function settingsUnauthorized() {
    invalidateSettingsChecks()
    resetRfidAccess()
    state.settingsUnauthorizedVersion++
  }
  function beginSettingsRead(kind: SettingsKind) {
    clearEvidence(kind)
    if (operation.pending) return null
    if (operation.uncertain && operation.kind === kind) operation.version++
    return operation.version
  }
  function observeSettingsRead(kind: SettingsKind, value: unknown) {
    const previous = kind === 'scan' ? scanEvidence.value : operation.kind === kind ? evidence.value : null
    if (previous && previous.signature !== signature(kind, value)) clearEvidence(kind)
  }

  // Polling can invalidate an explicit verification but cannot grant a new one.
  function observeConnection() {
    const current = fresh(connection) ? connection.data : null
    observeSettingsRead('scan', current)
    const accepted = receipt.value
    if (!accepted) return
    const job = validConnection(current) ? current.job : null
    if (job && job.id === accepted.job.id && job.deviceId === accepted.job.deviceId) {
      if (terminal(job)) {
        receipt.value = null
        scanEvidence.value = null
        feedback.scan.message = ''
      } else receipt.value = { ...accepted, awaitingRead: false, job }
    } else if (accepted.awaitingRead) receipt.value = { ...accepted, awaitingRead: false }
  }
  const stopWatching = watch(() => [connection.data, connection.stale, connection.error, connection.updatedAt],
    observeConnection, { flush: 'sync' })

  function confirmSettingsRead(kind: SettingsKind, value: unknown, version: number | null) {
    if (version === null || version !== operation.version || operation.pending) return
    const uncertain = operation.uncertain && operation.kind === kind
    if (!uncertain && !(kind === 'scan' && receipt.value)) return
    clearEvidence(kind)
    if (kind === 'scan') {
      if (!validConnection(value)) return
      if (connection.data !== value) connection.accept(value)
      if (!uncertain && !receipt.value) return
      const expected = receipt.value?.job.deviceId || operation.deviceId
      // Some receivers only return { online, job } when idle. An explicit
      // mismatch cannot be overridden, and any identity change revokes proof.
      const actual = value.deviceId || value.job?.deviceId
      if (expected && actual && expected !== actual) return
    }
    const key = signature(kind, value)
    if (!key) return
    const proof = { requestId: operation.requestId, version, time: Date.now(), signature: key }
    if (kind === 'scan') {
      scanEvidence.value = { ...proof, requestId: receipt.value?.requestId || operation.requestId }
      if (!uncertain) return
    }
    evidence.value = proof
    operation.checkedValue = value
    operation.message = kind === 'scan' ? '请在设备侧核对当前无运行中的扫描。' : '已读取当前设置，请核对上次提交和本次读取。'
  }

  async function checkScan() {
    if (state.scanChecking || state.busy || inactive()) return
    const version = beginSettingsRead('scan')
    connection.invalidate()
    const generation = connection.version
    state.scanChecking = true
    const controller = checkController = new AbortController()
    try {
      const current = await request<RfidConnection>('/api/rfid/scans/current', { signal: controller.signal })
      if (generation !== connection.version || controller.signal.aborted) return
      connection.accept(current)
      confirmSettingsRead('scan', connection.data, version)
    } catch (error) {
      if (!controller.signal.aborted && generation === connection.version) {
        if (error instanceof HttpError && error.status === 401) settingsUnauthorized()
        connection.fail(error, generation)
      }
    } finally {
      if (checkController === controller) {
        checkController = undefined
        state.scanChecking = false
      }
    }
  }

  function currentProof(proof: Evidence | null, id: string) {
    return !!proof && !!id && proof.requestId === id && proof.version === operation.version
      && Date.now() - proof.time < validity && !inactive() && !state.busy && !operation.pending
  }
  function canReleaseSettings() {
    return operation.uncertain && (operation.kind === 'rfid' || operation.kind === 'detection')
      && currentProof(evidence.value, operation.requestId)
      && evidence.value?.signature === signature(operation.kind, operation.checkedValue)
  }
  function canReleaseUncertainScan() {
    const activeId = receipt.value?.requestId || (operation.kind === 'scan' && operation.uncertain ? operation.requestId : '')
    return currentProof(scanEvidence.value, activeId) && !state.scanChecking && !state.pendingLaunch
      && fresh(connection) && scanEvidence.value?.signature === signature('scan', connection.data)
      && fresh(state.task) && finished(state.task.data)
      && fresh(state.health) && state.health.data?.status === 'UP'
      && fresh(state.robot) && !!state.robot.data?.reachable && !state.robot.data.stale
  }

  function removeRecord() {
    const item = JSON.parse(sessionStorage.getItem(storageKey) || 'null')
    if (item?.kind !== operation.kind || item?.requestId !== operation.requestId) throw new Error('本地操作记录已变化')
    sessionStorage.removeItem(storageKey)
    if (sessionStorage.getItem(storageKey) !== null) throw new Error('本地操作记录未能清除')
  }
  function release(kind: SettingsKind) {
    try { removeRecord() }
    catch { operation.error = '未能解除等待，请重新核实本地操作记录。'; return false }
    clearEvidence(kind)
    operation.uncertain = false
    operation.error = ''
    operation.message = feedback[kind].message = kind === 'scan'
      ? '已人工解除等待，未重发请求，原读卡结果仍无法确认。'
      : '已核对当前设置，未重发原请求。'
    return true
  }
  function releaseSettings(confirmed: boolean) {
    return confirmed && canReleaseSettings() && release(operation.kind!)
  }
  function releaseUncertainScan(confirmed: boolean) {
    if (!confirmed || !canReleaseUncertainScan()) return false
    if (!receipt.value) return release('scan')
    receipt.value = null
    scanEvidence.value = null
    feedback.scan.message = '已人工核对当前空闲，原请求未重发。'
    return true
  }

  async function writeSettings(kind: SettingsKind, payload?: unknown) {
    const result = feedback[kind]
    const reason = settingsBlock(kind)
    const body = kind === 'scan' ? null : snapshot(kind, payload)
    if (reason || (kind !== 'scan' && !body)) {
      // An ignored duplicate must not replace the feedback for the first write.
      if (!(kind === 'scan' && receipt.value) && (operation.kind !== kind || (!operation.pending && !operation.uncertain))) {
        Object.assign(result, emptyFeedback(), { error: reason || '提交内容不完整，设置未发送' })
      }
      return null
    }
    const id = requestId()
    const owner = accountVersion
    const deviceId = kind === 'scan' ? connection.data?.deviceId ?? '' : ''
    Object.assign(result, emptyFeedback())
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ kind, requestId: id, payload: body, deviceId }))
    } catch { result.error = '无法保存设置记录，已阻止写入'; return null }
    state.busy = true
    clearEvidence(kind)
    Object.assign(operation, { pending: true, kind, requestId: id, payload: body, deviceId, error: '', message: '', checkedValue: null })
    operation.version++
    let accepted = false
    try {
      const value = await request(endpoints[kind], {
        method: 'POST', headers: { 'X-Request-Id': id }, ...(body ? { body: JSON.stringify(body) } : {}),
      })
      if (!validSettings(kind, value)) throw new Error('写入响应字段缺失或类型错误')
      if (kind === 'scan' && validJob(value) && deviceId && value.deviceId !== deviceId) throw new Error('扫描回执设备与提交时不符')
      removeRecord()
      if (kind === 'scan' && validJob(value)) {
        accepted = true
        connection.invalidate()
        receipt.value = { requestId: id, job: value, awaitingRead: true }
        result.message = '读卡请求已发送，等待扫描结果。'
      } else if (kind === 'rfid' && record(value) && value.serverManaged === true) {
        result.mismatch = true
        result.error = '自动扫描已由后台管理，请核对服务端返回的生效值。'
      } else if (JSON.stringify(snapshot(kind, value)) !== JSON.stringify(body)) {
        result.mismatch = true
        result.error = '服务端返回值与提交不同，请核对差异。'
      } else {
        result.message = kind === 'detection' ? '检测设置已应用' : '自动 RFID 设置已应用'
      }
      operation.message = result.message
      operation.error = result.error
      return value
    } catch (error) {
      operation.uncertain = !(error instanceof HttpError) || error.status >= 500 || error.status === 408
      if (!operation.uncertain) {
        try { removeRecord() } catch { operation.uncertain = true }
      }
      if (error instanceof HttpError && error.status === 401 && accountVersion === owner) settingsUnauthorized()
      // RFID endpoints may echo a name or EPC in an error response.
      const action = kind === 'scan' ? '读卡请求' : '自动扫描设置'
      let detail = error instanceof Error ? error.message : String(error)
      if (kind !== 'detection') {
        if (error instanceof HttpError) {
          const reason = error.status === 403 ? '没有操作权限' : '请求失败'
          detail = action + ' · ' + reason + '（HTTP ' + error.status + '）'
        } else {
          detail = detail.startsWith('请求超时') ? action + '超时' : '无法核实' + action + '的回执'
        }
      }
      if (operation.uncertain) {
        operation.error = detail + (kind === 'scan' ? '。读卡结果待核对，请勿重复下发。'
          : '。应用结果待核对，请重新读取' + (kind === 'rfid' ? '自动扫描' : '检测') + '设置，勿重复提交。')
      } else operation.error = result.error = detail
      return null
    } finally {
      state.busy = false
      operation.pending = false
      if (accepted) void refreshFresh()
    }
  }
  return {
    settingsBlock, scanStatus, checkScan, writeSettings, beginSettingsRead, observeSettingsRead,
    settingsUnauthorized, invalidateSettingsChecks,
    confirmSettingsRead, canReleaseSettings, releaseSettings, canReleaseUncertainScan, releaseUncertainScan,
    dispose() { stopWatching(); checkController?.abort() },
  }
}
