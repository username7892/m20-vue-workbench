// Display-only tolerance for small clock differences between the browser and gateway.
export const futureTolerance = 5_000
export const snapshotLifetime = 15_000

// Never allow the browser's local zone, or Date.parse's rollover of invalid days.
export function deviceTime(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/.test(value)) return NaN
  const date = value.slice(0, 10)
  const day = new Date(date)
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) return NaN
  return Date.parse(value)
}

const beijing = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
})
export function deviceTimeText(value: unknown, now: number): string {
  if (value == null || value === '') return '未提供'
  const time = deviceTime(value)
  return Number.isFinite(time) && time <= now + futureTolerance ? beijing.format(time) : '时间待核对'
}

export function pageTimeText(value: number): string {
  return value > 0 && Number.isFinite(value) ? beijing.format(value) : '未提供'
}
