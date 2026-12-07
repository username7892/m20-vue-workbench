import type { MapMetadata } from './types'
export interface MapPoint { x:number; y:number }
export interface MapViewport { x:number;y:number;width:number;height:number }
export interface RelocationPose { mapId:string; mapKey:string; x:number; y:number; z:number; yaw:number }
export function validMap(map:MapMetadata | null): map is MapMetadata {
  return !!map && [map.width,map.height,map.resolution,map.originX,map.originY,map.originYaw].every(Number.isFinite)
    && map.width>0 && map.height>0 && map.resolution>0
}
export function mapSignature(map:MapMetadata | null,id:string) {
  return JSON.stringify([id,map?.width,map?.height,map?.resolution,map?.originX,map?.originY,map?.originYaw,map?.observedAt])
}
export function pixelToWorld(map:MapMetadata,point:MapPoint) {
  if(!validMap(map)||![point.x,point.y].every(Number.isFinite)||point.x<0||point.y<0||point.x>map.width||point.y>map.height)return null
  const dx=point.x*map.resolution,dy=(map.height-point.y)*map.resolution
  const world={x:map.originX+Math.cos(map.originYaw)*dx-Math.sin(map.originYaw)*dy,y:map.originY+Math.sin(map.originYaw)*dx+Math.cos(map.originYaw)*dy}
  return [world.x,world.y].every(Number.isFinite)?world:null
}
export function fullViewport(map:MapMetadata):MapViewport {return {x:0,y:0,width:map.width,height:map.height}}
function clampViewport(map:MapMetadata,v:MapViewport):MapViewport {
  return {...v,x:Math.max(0,Math.min(map.width-v.width,v.x)),y:Math.max(0,Math.min(map.height-v.height,v.y))}
}
export function zoomViewport(map:MapMetadata,v:MapViewport,factor:number,anchor:MapPoint={x:v.x+v.width/2,y:v.y+v.height/2}):MapViewport {
  if(![factor,v.x,v.y,v.width,v.height,anchor.x,anchor.y].every(Number.isFinite)||factor<=0||v.width<=0||v.height<=0)return fullViewport(map)
  const scale=Math.max(1,Math.min(16,map.width/v.width*factor)),width=map.width/scale,height=map.height/scale
  return clampViewport(map,{x:anchor.x-(anchor.x-v.x)*width/v.width,y:anchor.y-(anchor.y-v.y)*height/v.height,width,height})
}
export function panViewport(map:MapMetadata,v:MapViewport,dx:number,dy:number):MapViewport {
  return [dx,dy].every(Number.isFinite)?clampViewport(map,{...v,x:v.x+dx,y:v.y+dy}):v
}
export function clientToMap(map:MapMetadata,box:{left:number;top:number;width:number;height:number},x:number,y:number,viewport:MapViewport=fullViewport(map)) {
  if(!validMap(map)||![box.left,box.top,box.width,box.height,x,y].every(Number.isFinite)||box.width<=0||box.height<=0)return null
  if(![viewport.x,viewport.y,viewport.width,viewport.height].every(Number.isFinite)||viewport.width<=0||viewport.height<=0)return null
  const scale=Math.min(box.width/viewport.width,box.height/viewport.height)
  const local={x:(x-box.left-(box.width-viewport.width*scale)/2)/scale,y:(y-box.top-(box.height-viewport.height*scale)/2)/scale}
  if(local.x<0||local.y<0||local.x>viewport.width||local.y>viewport.height)return null
  const point={x:viewport.x+local.x,y:viewport.y+local.y}
  return pixelToWorld(map,point)?point:null
}
export function poseFromDrag(map:MapMetadata,start:MapPoint,end:MapPoint) {
  const origin=pixelToWorld(map,start),target=pixelToWorld(map,end)
  if(!origin||!target||Math.hypot(end.x-start.x,end.y-start.y)<1e-6||(target.x===origin.x&&target.y===origin.y))return null
  const yaw=Math.atan2(target.y-origin.y,target.x-origin.x)
  return {...origin,yaw}
}
