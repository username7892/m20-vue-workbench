import { request } from './api'
import type { Route } from './types'

interface RecordedDock {
  chargingPose: { x: number; y: number } | null
  mapKey: string | null
  chargingGeneration: number | null
  generation: number
  revision: number
}

export interface PatrolDock {
  x: number; y: number; yaw: number; generation: number; revision: number
}

export class PatrolDockError extends Error {
  constructor(message: string, readonly action: 'routes' | 'refresh') { super(message) }
}

export async function readPatrolDock(route: Route, mapKey: string, signal?: AbortSignal): Promise<PatrolDock | null> {
  const end = route.points.at(-1)
  if (end?.pointTask?.action !== 'CHARGE') return null
  if ((end.mode ?? 'FLAT') !== 'FLAT' || end.pointTask.waitMs || end.pointTask.manualApproval) {
    throw new PatrolDockError('回充末点需设在平地，请取消末点等待和人工确认', 'routes')
  }
  const data = await request<{ coordinates: RecordedDock }>(`/api/dock-coordinates?mapId=${end.mapId}`, { signal })
  const recorded = data?.coordinates
  if (!recorded?.chargingPose || recorded.mapKey !== mapKey || !Number.isSafeInteger(recorded.generation)
    || recorded.generation !== recorded.chargingGeneration || !Number.isSafeInteger(recorded.revision)) {
    throw new PatrolDockError('当前地图尚无充电位置记录。请让机器狗在当前地图定位就绪并稳定充电，系统会自动记录。', 'refresh')
  }
  const dx = recorded.chargingPose.x - end.x
  const dy = recorded.chargingPose.y - end.y
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) < .001) {
    throw new PatrolDockError('巡检末点与充电位置重合，请把末点设在桩外', 'routes')
  }
  return { x: end.x, y: end.y, yaw: Math.atan2(dy, dx), generation: recorded.generation, revision: recorded.revision }
}

export function samePatrolDock(a: PatrolDock | null, b: PatrolDock | null) {
  if (!a || !b) return a === b
  return a.generation === b.generation && Math.abs(Math.atan2(Math.sin(a.yaw - b.yaw), Math.cos(a.yaw - b.yaw))) < .001
}

export function patrolDockText(dock: PatrolDock | null) {
  return dock ? `\n末点 X ${dock.x.toFixed(3)} / Y ${dock.y.toFixed(3)} 米，面向充电桩 ${(dock.yaw * 180 / Math.PI).toFixed(1)}°，到点自动回充。` : ''
}
