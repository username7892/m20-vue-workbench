import type { Rfid } from './types'
import { rfidTime, rfidTimeWarning } from './rfidFeedback'

type Entry = Partial<Rfid>

function record(value: unknown): value is Entry {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function missing(value: unknown) {
  return value == null || value === ''
}

function normalizeEpc(value: unknown): string {
  if (typeof value !== 'string') return ''
  const epc = value.replace(/\s+/g, '').toUpperCase()
  // A masked or truncated string cannot establish a unique EPC, even if its suffix survived.
  return /^[A-Z0-9_-]+$/.test(epc) && /[A-Z0-9]/.test(epc) ? epc : ''
}

// Group by reception time before checking EPCs. A newer broken row must not resurrect an older tag.
function readBatch(input: unknown) {
  const reading: Entry = record(input) ? input : {}
  const tags = Array.isArray(reading.tags) ? reading.tags : []
  const badArray = reading.tags != null && !Array.isArray(reading.tags)
  const single = !badArray && !tags.length && reading.status === 'TAG_FOUND' && normalizeEpc(reading.epc)
  const candidates = single ? [reading] : tags
  const rows = candidates.map((item: unknown) => {
    const tag = record(item) ? item : {}
    const receivedAt = missing(tag.receivedAt) ? reading.receivedAt : tag.receivedAt
    return { tag, epc: normalizeEpc(tag.epc), receivedAt, time: rfidTime(receivedAt) }
  })
  const newest = rows.reduce((max, row) => Number.isFinite(row.time) ? Math.max(max, row.time) : max, -Infinity)
  const noTime = rows.every(row => missing(row.receivedAt))
  const latest = rows.filter(row => noTime || row.time === newest)
  const unique = new Map<string, Entry>()
  for (const row of latest) if (row.epc.endsWith('E0F')) unique.set(row.epc, row.tag)
  const uncertainTimes = noTime ? 0 : rows.filter(row => !Number.isFinite(row.time)).length
  return { reading, badArray, rows, newest, noTime, latest, unique, uncertainTimes }
}

export function rfidCandidates(reading: Rfid): Rfid[] {
  return readBatch(reading).rows.filter(row => row.epc).map(row => row.tag as Rfid)
}

/** The overview displays only the newest received result, never accumulated history. */
export function latestRfidTags(reading: Rfid): Rfid[] {
  const { unique } = readBatch(reading)
  return Array.from(unique, ([epc, tag]) => ({ ...tag, epc } as Rfid))
}

function registration(tag: Entry) {
  const person = tag.person
  if (person?.active === false) return '人员停用'
  if (tag.matchStatus === 'UNREGISTERED') return person ? '登记状态待核对' : '未登记'
  if (tag.matchStatus === 'REGISTERED') return '已登记'
  return '登记状态未知'
}

function describeBatch(batch: ReturnType<typeof readBatch>, valid: number, duplicate: boolean) {
  const { rows, latest, unique, noTime, uncertainTimes } = batch
  const total = rows.length
  if (!total) return ''
  const prefix = valid < total ? `本次返回 ${total} 条，可核实 ${valid} 条，${total - valid} 条待核对` : `本次返回 ${total} 条`
  if (!latest.length) return `${prefix}，批次时间无效，E0F 数量待核对`
  if (uncertainTimes) return `${prefix}，${uncertainTimes} 条批次时间待核对，E0F 数量待核对`
  const scope = noTime ? '批次时间未提供' : `最新批次 ${latest.length} 条`
  if (latest.some(row => !row.epc)) return `${prefix}，${scope}，E0F 数量待核对`
  if (noTime) return `${prefix}，本次返回中 E0F 去重 ${unique.size} 个，${scope}`
  if (total === latest.length && !duplicate) return `本次返回 ${total} 个，其中 E0F 结尾 ${unique.size} 个`
  return `${prefix}，${scope}，其中 E0F ${duplicate ? '去重后' : '结尾'} ${unique.size} 个`
}

/** One report, in service order. Keep excluded and malformed rows visible without using them as identities. */
export function rfidReport(input: unknown) {
  const batch = readBatch(input)
  const { reading, rows, badArray, noTime, newest } = batch
  const hasTags = reading.status === 'TAG_FOUND' || reading.status === 'MULTIPLE_TAGS'
  const empty = !badArray && !rows.length && missing(reading.epc)
  let message = ''
  if (reading.status === 'MULTIPLE_TAGS' && !rows.length) message = '已报告多标签，明细不完整'
  else if (badArray || (hasTags && !rows.length)) message = '标签明细不完整，请刷新读卡状态'
  else if (reading.status === 'NO_TAG_DETECTED') message = empty ? '未读到标签' : '上报状态与标签明细不一致，请核对'
  else if (reading.status === 'WAITING') message = '尚未收到读卡结果'
  else if (reading.status === 'SCANNING') message = '正在扫描，等待上报'
  else if (reading.status === 'ERROR') message = '读卡器报告读取异常，请核对手持机'
  else if (!hasTags) message = '读卡状态未知，请刷新核对'

  const registrations = new Map<string, string>()
  const conflicts = new Set<string>()
  const counts = new Map<string, number>()
  for (const { epc, tag, time } of rows) {
    if (!epc) continue
    const details = JSON.stringify([registration(tag), tag.person?.employeeNo, tag.person?.name, tag.person?.active])
    if (registrations.has(epc) && registrations.get(epc) !== details) conflicts.add(epc)
    registrations.set(epc, details)
    const key = `${time}:${epc}`
    if (noTime || Number.isFinite(time)) counts.set(key, (counts.get(key) ?? 0) + 1)
  }

  const sameBatch = rows.every(row => row.time === newest || noTime)
  const valid = rows.filter(row => row.epc).length
  const incomplete = badArray || valid !== rows.length || (hasTags && !rows.length)
    || (reading.status === 'NO_TAG_DETECTED' && !empty)
    || batch.uncertainTimes > 0
  const displayRows = rows.map(({ tag, epc, time, receivedAt }) => {
    const latest = time === newest
    const duplicate = (counts.get(`${time}:${epc}`) ?? 0) > 1
    const note = []
    if (!epc) note.push('EPC 缺失或无效')
    if (!Number.isFinite(time)) note.push(missing(receivedAt) ? '批次时间未提供' : '批次时间无效')
    else if (!latest) note.push('较早上报')
    if (epc && (latest || noTime)) note.push(epc.endsWith('E0F') ? incomplete ? 'E0F 结尾' : '计入 E0F' : '非 E0F')
    if (duplicate) note.push(noTime ? '重复 EPC，统计只计一次' : '同批重复，统计只计一次')
    const sharedTime = sameBatch && missing(tag.observedAt) && Number.isFinite(rfidTime(reading.observedAt))
    const observedAt = sharedTime ? reading.observedAt : tag.observedAt
    if (!missing(observedAt) && !Number.isFinite(rfidTime(observedAt))) note.push('采集时间无效')
    const status = !epc || conflicts.has(epc) ? '登记状态待核对' : registration(tag)
    const person = tag.person
    const name = status === '已登记' && person?.active === true && typeof person.name === 'string' ? person.name : ''
    return {
      epc, rawEpc: epc ? tag.epc : '', status, name, receivedAt, observedAt, sharedTime, note: note.join(' · '),
      skew: rfidTimeWarning(receivedAt, observedAt),
      unregistered: !incomplete && hasTags && latest && status === '未登记' && reading.online === true,
    }
  })
  return {
    message, incomplete, rows: displayRows, receivedAt: reading.receivedAt,
    summary: !rows.length && incomplete ? 'E0F 数量待核对'
      : describeBatch(batch, valid, Array.from(counts.values()).some(count => count > 1)),
    skew: rfidTimeWarning(reading.receivedAt, reading.observedAt) || displayRows.some(row => row.skew),
    online: reading.online === true,
  }
}
