import type { DetectionStreams, Video } from '../m20-console/types'
import { videoSources, type VideoSource } from '../m20-console/video'
import type { VideoProfiles, VideoRoute } from '../m20-console/videoProfiles'

const sources = [
  { id: 'vendor:front', name: '前摄', aliases: ['raw:front', 'front'] },
  { id: 'vendor:rear', name: '后摄', aliases: ['raw:rear', 'rear'] },
  { id: 'vendor:lowlight', name: '微光相机', aliases: [] },
  { id: 'detected:front', name: '前摄识别流', aliases: ['local-yolo:front', 'mjpeg:front'] },
  { id: 'detected:rear', name: '后摄识别流', aliases: ['local-yolo:rear', 'mjpeg:rear'] },
] as const

const gosVideoHosts = new Set(['172.20.21.2', '10.21.31.104'])

export type WorkbenchVideoSourceId = typeof sources[number]['id']
export interface WorkbenchVideoSource extends VideoSource {
  id: WorkbenchVideoSourceId
  playbackId: string
  profileSourceId?: string
}

function sourceMatches(source: typeof sources[number], id: string) {
  return source.id === id || source.aliases.some(alias => alias === id)
}

export function canonicalVideoSourceId(id: string): WorkbenchVideoSourceId | '' {
  return sources.find(source => sourceMatches(source, id))?.id ?? ''
}

export function videoProfileSourceIds(id: string): readonly string[] {
  const source = sources.find(item => sourceMatches(item, id))
  return source ? [source.id, ...source.aliases] : []
}

function streamKey(url?: string): string {
  if (!url) return ''
  try {
    const parsed = new URL(url, typeof location === 'undefined' ? 'http://workbench.invalid' : location.href)
    parsed.hash = ''
    parsed.pathname = parsed.pathname.replace(/\/+$/, '')
    for (const name of ['muted', 'autoplay', 'playsInline']) parsed.searchParams.delete(name)
    parsed.searchParams.sort()
    return parsed.href
  } catch {
    return url.trim()
  }
}

function findSource(catalog: VideoSource[], ...ids: string[]) {
  for (const id of ids) {
    const source = catalog.find(item => item.id === id && item.url)
    if (source) return source
  }
}

function localGosVideoUrl(url: string): string {
  if (typeof location === 'undefined' || !gosVideoHosts.has(location.hostname)) return url
  try {
    const media = new URL(url)
    if (!gosVideoHosts.has(media.hostname) || !['8080', '8889'].includes(media.port)) return url
    media.hostname = location.hostname
    return media.href
  } catch {
    return url
  }
}

export function workbenchVideoDefaults(
  video: Video | null,
  detections: DetectionStreams | null,
  localYoloWebrtcBase?: string,
): WorkbenchVideoSource[] {
  const catalog = videoSources(video, detections, localYoloWebrtcBase)
  const front = findSource(catalog, 'local-yolo:front', 'detected:front', 'mjpeg:front')
  const frontKeys = [front?.url, detections?.webrtcUrls?.front, detections?.streamUrls?.front].map(streamKey)
  const apiRear = detections?.webrtcUrls?.rear
  const advertisedRear: VideoSource | undefined = apiRear
    ? { id: 'detected:rear', name: '', url: apiRear, kind: 'frame', group: 'detections' }
    : undefined
  const rear = [findSource(catalog, 'local-yolo:rear'), findSource(catalog, 'mjpeg:rear'), advertisedRear]
    .find(source => source?.url && !frontKeys.includes(streamKey(source.url)))

  const inputs = {
    'vendor:front': findSource(catalog, 'vendor:front', 'raw:front'),
    'vendor:rear': findSource(catalog, 'vendor:rear', 'raw:rear'),
    'vendor:lowlight': findSource(catalog, 'vendor:lowlight'),
    'detected:front': front,
    'detected:rear': rear,
  }
  return sources.map(({ id, name }) => {
    const input = inputs[id]
    // The Jetson's front WebRTC/MJPEG endpoints share its preview lease. A
    // per-camera local YOLO URL needs neither that lease nor a source switch.
    const playbackId = id === 'detected:front' && input?.group === 'detections' ? id : input?.id ?? id
    return { id, name, playbackId, url: localGosVideoUrl(input?.url ?? ''), kind: input?.kind ?? 'frame', group: input?.group ?? 'video' }
  })
}

export function workbenchVideoDefaultUrl(source: WorkbenchVideoSource, route: VideoRoute): string {
  return route === 'local' || source.id === 'vendor:lowlight' ? source.url : ''
}

export function resolveWorkbenchVideoSources(
  defaults: WorkbenchVideoSource[], profiles: VideoProfiles, route: VideoRoute,
): WorkbenchVideoSource[] {
  const profile = profiles[route]
  return defaults.map(source => {
    const profileSourceId = Object.hasOwn(profile, source.id)
      ? source.id
      : videoProfileSourceIds(source.id).find(id => profile[id]?.url)
    const setting = profileSourceId ? profile[profileSourceId] : undefined
    if (setting?.url) {
      // An explicit address can be a completely independent stream. Keep its
      // playback separate from the Jetson's built-in unified preview control.
      return { ...source, ...setting, profileSourceId, playbackId: `manual:${source.id}` }
    }
    return { ...source, url: workbenchVideoDefaultUrl(source, route) }
  })
}

export function workbenchPlaybackSource(source?: WorkbenchVideoSource): VideoSource | undefined {
  if (!source) return undefined
  const { playbackId: id, name, url, kind, group } = source
  return { id, name, url, kind, group }
}
