import type { VideoSource } from './video'
import { validateMediaUrl } from './videoProfiles'
export type WindowCount=1|2|4
export interface VideoSlot {sourceId:string;open:boolean}
export interface VideoWallPreference {count:WindowCount;selected:number;windows:VideoSlot[]}
export const videoWallKey='m20-video-wall-v1'
const defaults=():VideoWallPreference=>({count:1,selected:0,windows:Array.from({length:4},()=>({sourceId:'',open:false}))})
export function readVideoWall():VideoWallPreference&{error:string} {
  try {
    const saved:unknown=JSON.parse(localStorage.getItem(videoWallKey)||'null')
    if(saved===null)return {...defaults(),error:''}
    const value=saved as VideoWallPreference
    if(!value||![1,2,4].includes(value.count)||!Number.isInteger(value.selected)||value.selected<0||value.selected>=value.count
      ||!Array.isArray(value.windows)||value.windows.length!==4||value.windows.some(s=>!s||typeof s.sourceId!=='string'||s.sourceId.length>200))throw new Error()
    return {count:value.count,selected:value.selected,windows:value.windows.map(s=>({sourceId:s.sourceId,open:false})),error:''}
  }catch{return {...defaults(),error:'无法读取多屏偏好，已恢复单屏布局'}}
}
export function saveVideoWall(value:VideoWallPreference) {
  try{localStorage.setItem(videoWallKey,JSON.stringify({count:value.count,selected:value.selected,windows:value.windows.map(s=>({sourceId:s.sourceId}))}))}
  catch{throw new Error('浏览器无法保存多屏偏好，设置仅本次页面生效')}
}
export function playbackUrl(source:VideoSource|undefined):string {
  if(!source?.url||validateMediaUrl(source.url))return ''
  const url=new URL(source.url,location.href)
  if(source.kind==='frame'){
    url.searchParams.set('muted','true');url.searchParams.set('autoplay','true');url.searchParams.set('playsInline','true')
  }
  return url.href
}
