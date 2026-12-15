import { configConflicts } from '../shared/routeChecks.js'
import type { Route } from './types'

export function chargingBlock(state: unknown) {
  if (state === 0) return ''
  if (state === 2) return '机器狗正在充电，暂不能启动巡检'
  if (state === 1 || state === 3) return '正在进退桩，请等待充电状态稳定'
  return '充电状态未知，请刷新并核对设备'
}

export function routeFeatureBlock(route: Pick<Route, 'points'> | undefined, charge: boolean) {
  const points = route?.points ?? []
  const messages = configConflicts(points)
  if (!charge && points.some(p => p.pointTask?.action === 'CHARGE')) messages.push('末点回充尚未验收，请选择不含回充点的路线')
  return messages.join('。')
}
