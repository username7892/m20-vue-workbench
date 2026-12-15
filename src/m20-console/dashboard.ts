import { HttpError } from './api'

interface TaskCounts {
  tasks: number
  succeeded: number
  failed: number
}
interface DetectionCounts {
  peopleTracks: number | null
  noHelmet: number | null
  rfidAbnormal: number | null
}

export type DashboardTotals = Partial<TaskCounts & DetectionCounts & {
  active: number
  cancelled: number
  other: number
  rfidReads: number | null
  rfidUnknown: number | null
  objectRecords: number | null
}>
type DailyCounts = TaskCounts & DetectionCounts & { date: string; objects: number | null }
type TaskSource = 'DEMO' | 'REAL' | 'UNKNOWN'
interface DashboardTask {
  source?: TaskSource
  id: string
  routeName: string
  status: string
  createdAt: string
  finishedAt: string | null
  failureCode: string | null
}
interface TaskPage {
  items: DashboardTask[]
  total: number
  page: number
  size: number
}
export interface DashboardSummary {
  from: string
  to: string
  zone: string
  generatedAt: string | null
  skippedRecords: number | undefined
  totals: DashboardTotals
  daily: DailyCounts[] | null
  categories: { label: string; count: number }[] | null
  tasks: TaskPage | null
  taskIssue?: { message: string; outOfRange?: boolean }
  taskCountConflict: boolean
}

const timeZone = 'Asia/Shanghai'
const dateFormatter = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
export function shanghaiToday(now = new Date()): string {
  const parts = dateFormatter.formatToParts(now)
  const part = (key: string) => parts.find(p => p.type === key)!.value
  return `${part('year')}-${part('month')}-${part('day')}`
}
export function daysBefore(date: string, days: number): string {
  const result = new Date(`${date}T00:00:00Z`)
  result.setUTCDate(result.getUTCDate() - days)
  return result.toISOString().slice(0, 10)
}
function validDate(date: unknown): date is string {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date
}
export function rangeError(from: string, to: string): string {
  if (!validDate(from) || !validDate(to)) return '请选择有效日期'
  if (from > to) return '开始日期不能晚于结束日期'
  return (Date.parse(to) - Date.parse(from)) / 86400000 >= 366 ? '一次最多查询366天' : ''
}

const statusLabels: Record<string, string> = {
  CREATED: '已创建', INITIALIZED: '已初始化', RUNNING: '进行中', PAUSED: '已暂停',
  SUCCEEDED: '成功', FAILED: '失败', CANCELED: '已取消', CANCELLED: '已取消',
}
export const statusText = (status: string) => Object.hasOwn(statusLabels, status) ? statusLabels[status] : status || '未知'
export function recordStatus(status: string) {
  if (Object.hasOwn(statusLabels, status)) return statusLabels[status]
  return /^[A-Z0-9_-]{1,32}$/.test(status) ? '状态待核对 · ' + status : '状态待核对'
}
function validTaskId(id: unknown): id is string {
  return typeof id === 'string' && !!id.trim() && id !== '.' && id !== '..' && !/[\uD800-\uDFFF]/u.test(id)
}
// Match requestPath's restrictions on the decoded path segment. Some valid task
// IDs can be shown in the list even though they cannot be used as report paths.
export const canOpenReport = (id: string) => validTaskId(id) && !/[/\\;?#%\u0000-\u001f\u007f]/.test(id)
export const reportHref = (id: string) => `/api/tasks/${encodeURIComponent(id)}/report.html`
export const dashboardTime = (value: string) => new Date(value).toLocaleString('zh-CN', { timeZone, hour12: false })

export function recordTimeIssue(task: DashboardTask, generatedAt: string | null) {
  const created = Date.parse(task.createdAt)
  const finished = task.finishedAt ? Date.parse(task.finishedAt) : null
  if (finished !== null && finished < created) return '结束早于创建'
  if (!generatedAt) return ''
  if (created > Date.parse(generatedAt)) return '创建晚于统计生成'
  if (finished !== null && finished > Date.parse(generatedAt)) return '结束晚于统计生成'
  return ''
}

export function taskSource(task: DashboardTask) {
  // Older servers expose no source. A non-demo ID alone cannot establish a real run.
  if (task.source === 'DEMO' || task.id.startsWith('demo-')) return '演示'
  return task.source === 'REAL' ? '实机' : '来源待核实'
}

export function sourceBreakdown(tasks: DashboardTask[]) {
  const counts = ['实机', '演示', '来源待核实'].map(label => {
    const items = tasks.filter(task => taskSource(task) === label)
    return label + ' ' + items.length + '（成功 ' + items.filter(task => task.status === 'SUCCEEDED').length + '）'
  })
  return counts.join(' · ')
}

const summaryLimit = 5
export function taskSummary(tasks: TaskPage) {
  return tasks.items.slice(0, summaryLimit)
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function detectionCount(value: unknown): value is number | null {
  return value === null || count(value)
}

// The server may use UTC or an explicit offset. Never infer the browser's local zone.
function timestamp(value: unknown): value is string {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/.test(value)
    && validDate(value.slice(0, 10)) && Number.isFinite(Date.parse(value))
}

function readTotals(raw: unknown): DashboardTotals {
  const result: DashboardTotals = {}
  if (!object(raw)) return result
  for (const field of ['tasks', 'succeeded', 'failed', 'active', 'cancelled', 'other'] as const) {
    if (count(raw[field])) result[field] = raw[field]
  }
  for (const field of ['peopleTracks', 'noHelmet', 'rfidReads', 'rfidAbnormal', 'rfidUnknown', 'objectRecords'] as const) {
    if (detectionCount(raw[field])) result[field] = raw[field]
  }
  return result
}

function readDaily(raw: unknown, from: string, to: string): DailyCounts[] | null {
  if (!Array.isArray(raw)) return null
  const seen = new Set<string>()
  const days: DailyCounts[] = []
  for (const row of raw) {
    if (!object(row)) return null
    const { date, tasks, succeeded, failed, peopleTracks, noHelmet, rfidAbnormal, objects } = row
    if (!validDate(date) || date < from || date > to || seen.has(date)
      || !count(tasks) || !count(succeeded) || !count(failed) || !detectionCount(peopleTracks)
      || !detectionCount(noHelmet) || !detectionCount(rfidAbnormal) || !detectionCount(objects)) return null
    seen.add(date)
    days.push({ date, tasks, succeeded, failed, peopleTracks, noHelmet, rfidAbnormal, objects })
  }
  return days
}

function readCategories(raw: unknown) {
  if (!Array.isArray(raw)) return null
  const seen = new Set<string>()
  const categories: { label: string; count: number }[] = []
  for (const row of raw) {
    if (!object(row) || typeof row.label !== 'string' || !row.label.trim() || !count(row.count)) return null
    const label = row.label.trim()
    if (seen.has(label)) return null
    seen.add(label)
    categories.push({ label, count: row.count })
  }
  return categories
}

function readTasks(raw: unknown, from: string, to: string, page: number, total?: number): Pick<DashboardSummary, 'tasks' | 'taskIssue'> {
  const reject = (message: string, outOfRange = false) => ({ tasks: null, taskIssue: { message, outOfRange } })
  if (!object(raw)) return reject('任务列表暂不可用')
  if (raw.page !== page || !count(page)) return reject('返回的任务页码与请求不符')
  if (!count(raw.size) || !raw.size) return reject('每页任务条数异常')
  if (!count(total) || !count(raw.total)) return reject('任务总数缺失或异常')
  if (total !== raw.total) return reject('任务数量待核对，统计与列表总数不一致')
  const offset = page * raw.size
  if (!count(offset)) return reject('任务分页范围异常')
  if (page > 0 && offset >= total) return reject('记录数量已变化，当前页超出范围', true)
  if (!Array.isArray(raw.items) || raw.items.length !== Math.min(raw.size, total - offset)) {
    return reject('本页任务条数与总数不符')
  }
  const seen = new Set<string>()
  const items: DashboardTask[] = []
  for (const row of raw.items) {
    if (!object(row)) return reject('任务记录格式异常')
    const { id, status, createdAt, routeName, finishedAt, failureCode } = row
    if (!validTaskId(id) || seen.has(id)) return reject('任务编号无效或重复')
    if (!timestamp(createdAt) || typeof status !== 'string'
      || (routeName != null && typeof routeName !== 'string')
      || (finishedAt != null && !timestamp(finishedAt))
      || (failureCode != null && typeof failureCode !== 'string')) return reject('任务记录字段异常')
    const day = shanghaiToday(new Date(createdAt))
    if (day < from || day > to) return reject('任务创建日期不在查询范围内')
    seen.add(id)
    const source = row.source === 'DEMO' || row.source === 'REAL' || row.source === 'UNKNOWN' ? row.source : undefined
    items.push({ ...(source && { source }), id, status, createdAt, routeName: routeName?.trim() || '', finishedAt: finishedAt ?? null, failureCode: failureCode ?? null })
  }
  return { tasks: { page, size: raw.size, total, items } }
}

export function hasDetectionStats({ totals, categories }: DashboardSummary) {
  return !!categories?.length || [totals.noHelmet, totals.rfidAbnormal, totals.rfidUnknown, totals.objectRecords]
    .some(value => value !== undefined)
}

function parseDashboard(raw: unknown, from: string, to: string, page: number): DashboardSummary {
  if (!object(raw) || raw.from !== from || raw.to !== to) throw new Error('统计响应异常，请核对查询日期和接口版本')
  if (typeof raw.zone !== 'string' || ![timeZone, '+08:00', 'UTC+08:00', 'GMT+08:00'].includes(raw.zone)) {
    throw new Error('统计响应异常，请核对北京时间统计时区')
  }
  const totals = readTotals(raw.totals)
  const pageTotal = object(raw.tasks) ? raw.tasks.total : undefined
  const taskCountConflict = count(totals.tasks) && count(pageTotal) && totals.tasks !== pageTotal
  return {
    from, to, zone: raw.zone,
    generatedAt: timestamp(raw.generatedAt) ? raw.generatedAt : null,
    skippedRecords: count(raw.skippedRecords) ? raw.skippedRecords : undefined,
    totals, taskCountConflict,
    daily: readDaily(raw.daily, from, to),
    categories: readCategories(raw.categories),
    ...readTasks(raw.tasks, from, to, page, totals.tasks),
  }
}

export async function readDashboard(from: string, to: string, page: number, signal: AbortSignal): Promise<DashboardSummary> {
  const query = new URLSearchParams({ from, to, page: String(page) })
  let response: Response | undefined
  let body: unknown
  try {
    response = await fetch(`/api/dashboard?${query}`, { signal, cache: 'no-store', headers: { Accept: 'application/json' } })
    if (response.ok || response.status === 503) {
      body = await response.json()
    }
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) throw error
    if (response?.status === 503) throw new HttpError(503, '统计服务暂不可用 · HTTP 503')
    if (error instanceof SyntaxError) throw new Error('统计响应异常，无法解析统计数据')
    throw new Error('网络错误，请检查连接后重试')
  }
  if (!response.ok) {
    if (response.status === 401) throw new HttpError(401, '登录状态已失效，请登录后重新查询')
    if (response.status === 403) throw new HttpError(403, '无权查看统计记录，请核对访问权限')
    if (response.status === 503) {
      throw new HttpError(503, object(body) && body.error === 'M20 后端未配置' ? '统计服务未接通' : '统计服务暂不可用 · HTTP 503')
    }
    throw new HttpError(response.status, `读取失败 · HTTP ${response.status}`)
  }
  return parseDashboard(body, from, to, page)
}
