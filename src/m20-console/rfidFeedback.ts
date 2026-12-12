import type { Rfid } from './types'

export interface RfidConnection {
  online:boolean
  job:{id:string;deviceId:string;state:string;expiresAt:string}|null
  deviceId?:string|null
  lastSeenAt?:string|null
  serverTime?:string|null
}
export function rfidConnectionText(connection:RfidConnection|null, anonymous = false):string {
  if(!connection||typeof connection.online!=='boolean')return '手持机连接未知'
  const job=connection.job
  if (anonymous) {
    const state = ['QUEUED','SCANNING','RUNNING','COMPLETED','TIMEOUT'].includes(job?.state || '') ? job?.state : '状态未知'
    return (connection.online ? '手持机在线' : '手持机离线') + (job ? ' · 扫描 ' + state : ' · 等待扫描')
  }
  return `${connection.online?'手持机在线':'手持机离线'}${job?` · 扫描 ${job.state} · ${job.id}`:' · 等待扫描'}`
}

export function rfidTime(value: unknown) {
  return typeof value === 'string' ? Date.parse(value) : NaN
}

export function formatRfidTime(value: unknown): string {
  const time = rfidTime(value)
  return Number.isFinite(time) ? new Date(time).toLocaleString('zh-CN', { hour12: false }) : '未提供'
}

export function rfidTimeWarning(receivedAt: unknown, observedAt: unknown) {
  return Math.abs(rfidTime(receivedAt) - rfidTime(observedAt)) > 120000
}

export function rfidTimingText(reading: Pick<Rfid, 'receivedAt' | 'observedAt'> | null): string {
  if (!reading) return '接收时间：未提供'
  const skew = rfidTimeWarning(reading.receivedAt, reading.observedAt)
  return `服务端接收：${formatRfidTime(reading.receivedAt)} · 设备采集：${formatRfidTime(reading.observedAt)}${skew ? ' · 设备时间偏差或上传延迟，请核对时钟' : ''}`
}
