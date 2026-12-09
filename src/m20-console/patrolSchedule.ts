import type { PatrolSchedule } from './types'

export function scheduleMotionBlock(schedule?: PatrolSchedule | null) {
  if (schedule?.state === 'STOPPING') return '正在核对周期巡检的本轮启动结果'
  if (schedule?.enabled || schedule?.state === 'STARTING') return '请先停用周期巡检'
  return ''
}
