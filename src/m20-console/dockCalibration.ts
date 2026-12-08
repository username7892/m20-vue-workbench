import { HttpError, request } from './api'

export interface DockPose { x: number; y: number; z: number; yaw: number; mapId: number }
export interface DockCalibration { mapId: number; dock: DockPose; version: number; updatedAt: string }

function readCalibration(value: unknown, mapId: number): DockCalibration {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('桩位响应不完整，请重新读取核实')
  const { dock, version, updatedAt, mapId: savedMapId } = value as Partial<DockCalibration>
  if (!dock || savedMapId !== mapId || dock.mapId !== mapId || ![dock.x, dock.y, dock.z, dock.yaw].every(Number.isFinite)
    || Math.abs(dock.yaw) > Math.PI || typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0
    || typeof updatedAt !== 'string' || !Number.isFinite(Date.parse(updatedAt))) {
    throw new Error('桩位坐标、地图或版本无效，请重新读取核实')
  }
  return { dock, version, updatedAt, mapId }
}

export async function getDockCalibration(mapId: number, signal = AbortSignal.timeout(12000)) {
  const response = await fetch('/api/dock-calibrations/' + mapId, {
    cache: 'no-store', headers: { Accept: 'application/json' }, signal,
  })
  if (!response.ok) throw new HttpError(response.status, `HTTP ${response.status}：桩位读取失败，请重新读取`)
  // Only an authoritative 204 permits a new calibration at version 0.
  return response.status === 204 ? null : readCalibration(await response.json(), mapId)
}

export async function saveDockCalibration(dock: DockPose, version: number) {
  return readCalibration(await request('/api/dock-calibrations/' + dock.mapId, {
    method: 'PUT', body: JSON.stringify({ dock, version }),
  }), dock.mapId)
}
