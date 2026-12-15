import type { VideoSource } from './video'

export type VideoRoute = 'local' | 'server'
export interface MediaSetting { url: string; kind: VideoSource['kind'] }
export type VideoProfiles = Record<VideoRoute, Record<string, MediaSetting>>
export const videoProfileKey = 'm20-video-profiles-v1'
export const emptyProfiles = (): VideoProfiles => ({ local: {}, server: {} })

export function validateMediaUrl(value: string, base = location.href): string {
  if (!value.trim()) return ''
  try {
    // Only root-relative paths or absolute HTTP(S) URLs are meaningful browser media addresses.
    if (!/^https?:\/\//i.test(value.trim()) && !/^\/(?!\/)/.test(value.trim())) return '仅支持 HTTP(S) 播放地址或 / 开头的同源路径；RTSP 请先接入媒体服务'
    const url = new URL(value.trim(), base)
    if (url.username || url.password || [...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()].some(key => /token|auth|pass|secret|credential|signature|(^|[_-])(key|sig)($|[_-])/i.test(key))) return 'URL 不得包含账号、密码或令牌等凭据；请使用媒体服务的安全登录机制'
    if (new URL(base).protocol === 'https:' && url.protocol === 'http:') return '当前为 HTTPS 页面，不能播放 HTTP 混合内容；请配置 HTTPS 媒体服务'
    if (url.origin !== new URL(base).origin) return '请使用当前工作台的同源视频地址，例如 /media/camera-front/'
    return ''
  } catch { return '视频 URL 无效，请填写 HTTP(S) 播放地址' }
}

export function resolveProfile(defaults: VideoSource[], profiles: VideoProfiles, route: VideoRoute): VideoSource[] {
  const catalog = [...defaults]
  for (const [id, name] of [['front','前置'], ['rear','后置'], ['lowlight','微光']]) {
    if (!catalog.some(source => source.group !== 'local-yolo' && source.id.endsWith(`:${id}`))) catalog.push({id:`vendor:${id}`,name:`${name} · 自定义播放源`,url:'',kind:'frame',group:'video'})
  }
  for (const id of Object.keys(profiles[route])) {
    if (!catalog.some(source => source.id === id)) catalog.push({id,name:id,url:'',kind:'frame',group:'video'})
  }
  return catalog.map(source => {
    const setting = profiles[route][source.id]
    return {...source, url:setting?.url ?? (route === 'local' ? source.url : ''), kind:setting?.kind ?? source.kind}
  })
}

export function saveProfiles(profiles: VideoProfiles, storage: Pick<Storage,'setItem'> = localStorage, route: VideoRoute = 'local') {
  for (const profile of Object.values(profiles)) for (const setting of Object.values(profile)) {
    const error = validateMediaUrl(setting.url)
    if (error) throw new Error(error)
  }
  try { storage.setItem(videoProfileKey, JSON.stringify({...profiles,route})) }
  catch { throw new Error('浏览器存储不可用，配置未保存；请检查浏览器存储权限') }
}

// Migrate previously saved GOS camera URLs in memory without changing storage.
function savedAddress(address: string) {
  if (!address) return ''
  const url = new URL(address, location.href)
  if (url.username || url.password || ![location.hostname, '10.21.31.104', '172.20.21.2'].includes(url.hostname)) return address
  const vendor = /^\/vendor-(front|rear)\.html$/.exec(url.pathname)
  if (url.port === '8080' && vendor) return '/media/camera-' + vendor[1] + '/' + url.search
  const channel = /^\/(camera-(?:front|rear|lowlight)(?:-detected)?)\/?$/.exec(url.pathname)
  if (url.port === '8889' && channel) return '/media/' + channel[1] + '/' + url.search
  return address
}

export function readProfiles(storage?: Pick<Storage,'getItem'>): { profiles: VideoProfiles; route: VideoRoute; error: string } {
  try {
    const value: unknown = JSON.parse((storage || localStorage).getItem(videoProfileKey) || 'null')
    const profiles = emptyProfiles()
    if (value === null) return {profiles,route:'local',error:''}
    if (!value || typeof value !== 'object') throw new Error()
    for (const route of ['local','server'] as const) {
      const profile = (value as Record<string,unknown>)[route]
      if (!profile || typeof profile !== 'object' || Array.isArray(profile)) throw new Error()
      for (const [id, setting] of Object.entries(profile)) {
        if (!setting || typeof setting.url !== 'string' || !['frame','mjpeg'].includes(setting.kind)) throw new Error()
        const url = savedAddress(setting.url)
        if (validateMediaUrl(url)) throw new Error()
        profiles[route][id] = { url, kind: setting.kind }
      }
    }
    const selected = (value as Record<string,unknown>).route
    if (selected !== undefined && selected !== 'local' && selected !== 'server') throw new Error()
    return {profiles,route:selected === 'server' ? 'server' : 'local',error:''}
  } catch { return {profiles:emptyProfiles(),route:'local',error:'无法读取浏览器视频配置或配置不安全，已恢复本地 API 默认值；请重新配置'} }
}
