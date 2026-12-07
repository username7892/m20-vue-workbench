import type { Video, DetectionStreams } from './types'
export interface VideoSource { id: string; name: string; url: string; kind: 'frame' | 'mjpeg'; group: 'video' | 'detections' | 'local-yolo' }
const localYoloCameras = [['front', '前摄'], ['rear', '后摄'], ['lowlight', '微光']] as const

export function videoSources(
  video: Video | null,
  detections: DetectionStreams | null,
  localYoloWebrtcBase = import.meta.env.VITE_LOCAL_YOLO_WEBRTC_BASE || '',
): VideoSource[] {
  const sources: VideoSource[] = (video?.enabled ? video.cameras : []).map(camera => ({ id: `vendor:${camera.id}`, name: `${camera.name} · 厂商原流`, url: camera.playerUrl, kind: 'frame', group: 'video' }))
  const cameraName = (id: string) => ({ front:'前置', rear:'后置', lowlight:'微光', edgeFront:'边缘前置' }[id] || id)
  for (const [prefix, urls, label, kind] of [
    ['raw', detections?.webrtcRawUrls, '原始 WebRTC', 'frame'],
    ['detected', detections?.webrtcUrls, '检测叠加 WebRTC', 'frame'],
    ['mjpeg', detections?.streamUrls, 'MJPEG', 'mjpeg'],
  ] as const) {
    for (const [id, url] of Object.entries(urls || {})) {
      if (!url || prefix === 'detected' && id === 'rear') continue
      const title = `${cameraName(id)} · ${label}`
      const name = prefix !== 'detected' ? title : id === 'front'
        ? 'Jetson · 统一检测叠加 WebRTC · 可选输入'
        : `Jetson · ${title}`
      sources.push({ id:`${prefix}:${id}`, name, url, kind, group:'detections' })
    }
  }
  const localBase = localYoloWebrtcBase.trim().replace(/\/+$/, '')
  if (localBase) {
    for (const [id, name] of localYoloCameras) {
      sources.push({
        id: `local-yolo:${id}`, name: `本机 YOLO · ${name}`,
        url: `${localBase}/dp-yolo-${id}`, kind: 'frame', group: 'local-yolo',
      })
    }
  }
  return sources
}
