import type { Rfid } from './types'

export interface RfidConnection {
  online:boolean
  job:{id:string;deviceId:string;state:string;expiresAt:string}|null
  deviceId?:string|null
  lastSeenAt?:string|null
  serverTime?:string|null
}
export function rfidConnectionText(connection:RfidConnection|null):string {
  if(!connection||typeof connection.online!=='boolean')return '手持机连接未知'
  const job=connection.job
  return `${connection.online?'手持机在线':'手持机离线'}${job?` · 扫描 ${job.state} · ${job.id}`:' · 等待扫描'}`
}
export function rfidTimingText(reading:Rfid|null):string {
  if(!reading)return '接收时间：未提供'
  const show=(value?:string|null)=>value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('zh-CN',{hour12:false}):'未提供'
  const received=Date.parse(reading.receivedAt||''),observed=Date.parse(reading.observedAt||'')
  const skew=Number.isFinite(received)&&Number.isFinite(observed)&&Math.abs(received-observed)>120000
  return `服务端接收：${show(reading.receivedAt)} · 设备采集：${show(reading.observedAt)}${skew?' · 设备时间偏差或上传延迟，请核对时钟':''}`
}
