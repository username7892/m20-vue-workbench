import express from 'express'
import { execFile } from 'node:child_process'
import { createM20CameraSnapshot } from './m20CameraSnapshot.js'
import { createM20LiveScanStream } from './m20LiveScan.js'
import { createM20MapAsset } from './m20MapAsset.js'
import { createM20OdometryStream } from './m20Odometry.js'
import { m20NosSshArgs } from './m20NosSsh.js'
import { createM20RouteMaps } from './m20RouteMaps.js'
import { createM20TopicRecording } from './m20TopicRecording.js'
import { createM20VideoRecording } from './m20VideoRecording.js'
import { backendOrigin, createM20WorkspaceProxy, proxyRequest, requestPath } from './m20WorkspaceProxy.js'

const routes = [
  [/^\/(dashboard|system\/(health|video)|robot\/(status|charge)|stream)$/, ['GET']],
  [/^\/robot\/actions$/, ['POST']],
  [/^\/(map\/(available|metadata|image|point-cloud\/[^/]+)|internal\/session)$/, ['GET']],
  [/^\/map\/selected\/[^/]+$/, ['PUT']],
  [/^\/internal\/operations$/, ['POST']],
  [/^\/routes$/, ['GET', 'POST']],
  [/^\/routes\/selection$/, ['GET', 'PUT']],
  [/^\/routes\/[^/]+$/, ['PUT', 'DELETE']],
  [/^\/tasks$/, ['POST']],
  [/^\/tasks\/(active|latest|[^/]+(\/(events|report\.(html|json)|dock-diagnostic))?)$/, ['GET']],
  [/^\/tasks\/[^/]+\/(pause|resume|cancel)$/, ['POST']],
  [/^\/patrol\/(last-route|interruptions(\/[^/]+\/snapshot)?)$/, ['GET']],
  [/^\/patrol\/schedule$/, ['GET', 'PUT']],
  [/^\/patrol\/schedule\/(enable|disable)$/, ['POST']],
  [/^\/dock-calibrations\/\d+$/, ['GET', 'PUT']],
  [/^\/dock-coordinates$/, ['GET']],
  [/^\/dock-coordinates\/(offset|confirm)$/, ['POST']],
  [/^\/record\/(files|status)$/, ['GET']],
  [/^\/record\/(start|stop|sync)$/, ['POST']],
  [/^\/(detections(\/history|\/live|\/[^/]+\/snapshot)?|detection\/(front|rear|lowlight)\/video)$/, ['GET']],
  [/^\/detections\/armed$/, ['GET', 'POST']],
  [/^\/rfid\/(status|history|people|scans\/current)$/, ['GET']],
  [/^\/rfid\/auto-scan$/, ['GET', 'POST']],
  [/^\/rfid\/scans$/, ['POST']],
  [/^\/personnel-auth\/(csrf|me)$/, ['GET']],
  [/^\/personnel-auth\/(login|logout)$/, ['POST']],
  [/^\/personnel-auth\/accounts$/, ['GET', 'POST']],
  [/^\/personnel-auth\/accounts\/[^/]+$/, ['PUT']],
  [/^\/personnel(\/[^/]+\/(cards|photos))?$/, ['GET', 'POST']],
  [/^\/personnel\/[^/]+$/, ['GET', 'PUT']],
  [/^\/personnel\/[^/]+\/cards\/replace$/, ['POST']],
  [/^\/personnel\/[^/]+\/cards\/[^/]+$/, ['DELETE']],
  [/^\/personnel\/[^/]+\/photos\/[^/]+$/, ['GET', 'DELETE']],
  [/^\/personnel\/imports\/(preview|[^/]+\/commit)$/, ['POST']],
  [/^\/evidence-(files(\/content)?|records|sessions(\/[^/]+(\/(rfid\.csv|archive\.zip))?)?)$/, ['GET']]
]

const consoleScope = { pathPrefix: '/api', upstreamPathPrefix: '/api', cookiePrefix: 'm20_console_' }
const detectionScope = { pathPrefix: '/api/m20-detection', upstreamPathPrefix: '', cookiePrefix: 'm20_detection_' }
const detectionRoutes = [[/^\/preview$/, ['PUT']], [/^\/source$/, ['GET', 'POST']]]
const legacyPages = new Set(['/', '/index.html', '/route-tasks.html', '/internal.html', '/evidence-files.html'])

function failure(res, status, error) {
  return res.status(status).json({ success: false, error })
}

function requireSameOriginMutation(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD') return next()
  if (req.headers['sec-fetch-site'] === 'cross-site') return failure(res, 403, '操作必须从当前巡检平台发起')
  const origin = req.headers.origin
  if (origin) {
    try {
      const url = new URL(origin)
      if (url.host !== req.headers.host) return failure(res, 403, '操作必须从当前巡检平台发起')
    } catch {
      return failure(res, 403, '操作必须从当前巡检平台发起')
    }
  }
  return next()
}

function allowlistedProxy(upstream, scope, allowedPaths, unconfigured) {
  return (req, res) => {
    let pathname
    try {
      pathname = requestPath(req.url)
    } catch {
      return failure(res, 400, 'M20 接口路径无效')
    }
    const methods = allowedPaths.find(([pattern]) => pattern.test(pathname))?.[1]
    if (!methods) return failure(res, 404, 'M20 接口不存在')
    if (!methods.includes(req.method === 'HEAD' ? 'GET' : req.method)) {
      return failure(res.set('Allow', methods.join(', ')), 405, 'M20 接口不支持此方法')
    }
    if (!upstream) return failure(res, 503, unconfigured)
    return proxyRequest(req, res, upstream, '', undefined, scope)
  }
}

export function createM20ConsoleRouter(env = process.env) {
  const backend = backendOrigin(env.M20_BACKEND_URL || env.VITE_API_TARGET)
  const legacyOrigin = backend && new URL(backend)
  if (legacyOrigin && env.M20_LISTEN_HOST && ['127.0.0.1', 'localhost', '[::1]'].includes(legacyOrigin.hostname)) {
    legacyOrigin.hostname = env.M20_LISTEN_HOST
  }
  const detection = backendOrigin(env.M20_DETECTION_URL, 'M20_DETECTION_URL')
  const lowlightMedia = backendOrigin(env.M20_LOWLIGHT_WEBRTC_ORIGIN, 'M20_LOWLIGHT_WEBRTC_ORIGIN')
  const router = express.Router({ caseSensitive: true })
  router.use('/api', requireSameOriginMutation)
  if (lowlightMedia) {
    const lowlight = {
      id: 'lowlight',
      name: '微光相机',
      playerUrl: new URL('/camera-lowlight', lowlightMedia).href,
    }
    router.get('/api/system/video', async (req, res) => {
      if (!backend) return res.json({ enabled: true, cameras: [lowlight] })
      let video
      try {
        const response = await fetch(new URL('/api/system/video', backend), { signal: AbortSignal.timeout(5000) })
        if (!response.ok) return failure(res, response.status, '设备视频源暂不可用')
        video = await response.json()
      } catch {
        return failure(res, 502, '设备视频源暂不可用')
      }
      const cameras = video?.enabled && Array.isArray(video.cameras) ? video.cameras : []
      return res.json({ ...video, enabled: true, cameras: [...cameras.filter(camera => camera.id !== lowlight.id), lowlight] })
    })
  }
  router.get('/api/workbench/odom', createM20OdometryStream(env))
  router.get('/api/workbench/scan', createM20LiveScanStream(env))
  const nos = m20NosSshArgs(env)
  router.get('/api/workbench/mapping-ready', (req, res) => {
    if (!nos) return failure(res, 503, '106 的 SSH 连接未配置')
    execFile('ssh', [...nos, 'sudo -n /usr/local/sbin/m20-start-named-map --check'], { timeout: 8000 }, error => {
      if (error) {
        if (error.code === 255 || error.killed) return failure(res, 503, '暂时无法通过 SSH 连接 106，请检查机器人网络')
        return failure(res, 409, '106 的命名建图权限未就绪，请由管理员安装命名建图授权')
      }
      res.json({ ready: true })
    })
  })
  router.get('/api/workbench/cameras/:camera/snapshot', createM20CameraSnapshot(backend))
  router.get('/api/workbench/maps', createM20MapAsset(env, 'catalog'))
  router.get('/api/workbench/maps/:id/cloud', createM20MapAsset(env, 'cloud'))
  router.get('/api/workbench/maps/:id/grid', createM20MapAsset(env, 'grid'))
  router.use('/api/workbench/route-maps', createM20RouteMaps(env, backend))
  router.use('/api/workbench/topic-recordings', createM20TopicRecording(env, backend))
  router.use('/api/workbench/video-recordings', createM20VideoRecording(env))
  router.use('/api/m20', createM20WorkspaceProxy(backend?.href))
  router.use('/api/m20-detection', allowlistedProxy(detection, detectionScope, detectionRoutes, '检测源控制服务未配置'))
  router.use('/api', allowlistedProxy(backend, consoleScope, routes, 'M20 后端未配置'))
  router.use('/legacy-open', (req, res) => {
    if (!legacyPages.has(req.url.split('?')[0])) return failure(res, 404, '旧控制台页面不存在')
    if (req.method !== 'GET' && req.method !== 'HEAD') return failure(res, 405, '旧控制台链接仅支持访问网页')
    if (!legacyOrigin) return failure(res, 503, 'M20 后端未配置，请设置 M20_BACKEND_URL')
    return res.redirect(302, new URL(req.url, legacyOrigin).href)
  })
  return router
}
