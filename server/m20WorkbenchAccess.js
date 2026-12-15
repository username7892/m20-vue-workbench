import { backendOrigin, proxyRequest } from './m20WorkspaceProxy.js'

// Only the configured GOS media service can be an upstream. Camera catalog
// entries select a known path, never a host supplied by the browser.
const channel = 'camera-(?:front|rear|lowlight)(?:-detected)?'
const player = new RegExp('^/(' + channel + ')/(?:reader[.]js)?$')
const offer = new RegExp('^/' + channel + '/whep$')
const session = new RegExp('^/' + channel + '/whep/[a-zA-Z0-9_-]+$')
const upstreamCamera = new RegExp('^/(' + channel + ')/?$')
const legacyFiles = new Set([
  '/', '/index.html', '/route-tasks.html', '/internal.html', '/evidence-files.html',
  '/styles.css', '/console-theme.css', '/contracts.js', '/charge-status.js', '/charge-status.css',
  '/person-map.js', '/task-status.js', '/app.js', '/mapping.js', '/rfid.js', '/status-chips.js',
  '/slam-map.js', '/camera-card.js', '/init-check.js', '/internal.js', '/evidence-files.css',
  '/evidence-files.js', '/route-tasks.css', '/task-activity.js', '/dock-calibration.js', '/route-tasks.js',
])

function playerPath(address) {
  if (!address || typeof address !== 'string') return ''
  const url = URL.parse(address, 'http://workbench.invalid')
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return ''
  const vendor = /^\/vendor-(front|rear)\.html$/.exec(url.pathname)
  const camera = vendor ? 'camera-' + vendor[1] : upstreamCamera.exec(url.pathname)?.[1]
  if (camera) return '/media/' + camera + '/' + url.search
  if (/^\/api\/detection\/(front|rear|lowlight)\/video$/.test(url.pathname)) return url.pathname + url.search
  return address.startsWith('/') && url.origin === 'http://workbench.invalid' ? url.pathname + url.search : ''
}

function catalog(data, video, lowlight) {
  if (video) {
    const cameras = data?.enabled && Array.isArray(data.cameras) ? data.cameras : []
    const mapped = cameras.map(camera => ({ ...camera, playerUrl: playerPath(camera.playerUrl) }))
    if (lowlight && !mapped.some(camera => camera.id === 'lowlight')) {
      mapped.push({ id: 'lowlight', name: '微光相机', playerUrl: '/media/camera-lowlight/' })
    }
    return { ...data, enabled: Boolean(data?.enabled || lowlight), cameras: mapped }
  }
  for (const key of ['webrtcUrls', 'webrtcRawUrls', 'streamUrls']) {
    if (!data[key]) continue
    data[key] = Object.fromEntries(Object.entries(data[key]).map(([name, url]) => [name, playerPath(url)]))
  }
  return data
}

export function installWorkbenchAccess(router, env, backend, requireSameOriginMutation) {
  const configuredMedia = backendOrigin(env.M20_WEBRTC_ORIGIN, 'M20_WEBRTC_ORIGIN')
  const media = configuredMedia ?? (backend && new URL(backend))
  if (!configuredMedia && media) media.port = '8889'
  const lowlight = backendOrigin(env.M20_LOWLIGHT_WEBRTC_ORIGIN, 'M20_LOWLIGHT_WEBRTC_ORIGIN')
  const mediaScope = { pathPrefix: '/media', upstreamPathPrefix: '', cookiePrefix: 'm20_media_', anonymous: true }
  const legacyScope = { pathPrefix: '/legacy-open', upstreamPathPrefix: '', cookiePrefix: 'm20_legacy_' }

  for (const prefix of ['/api', '/api/m20']) {
    for (const path of ['/system/video', '/detections']) {
      const video = path === '/system/video'
      router.get(prefix + path, async (req, res) => {
        res.set('Cache-Control', 'no-store')
        if (!backend) {
          if (video && lowlight) return res.json(catalog({}, true, true))
          return res.status(503).json({ error: 'M20 后端未配置' })
        }
        try {
          const url = new URL('/api' + path, backend)
          url.search = new URL(req.url, backend).search
          const response = await fetch(url, {
            signal: AbortSignal.timeout(12000), redirect: 'error',
            headers: { Accept: 'application/json', ...(req.headers.authorization ? { Authorization: req.headers.authorization } : {}) },
          })
          if (!response.ok) {
            await response.body?.cancel()
            return res.status(response.status).json({ error: '无法读取视频或检测状态' })
          }
          const data = await response.json()
          if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('无效的响应')
          return res.json(catalog(data, video, lowlight))
        } catch {
          return res.status(502).json({ error: '视频或检测服务不可用' })
        }
      })
    }
  }

  router.use('/media', requireSameOriginMutation, (req, res) => {
    const path = req.url.split('?')[0]
    const methods = player.test(path) ? ['GET', 'HEAD'] : offer.test(path) ? ['OPTIONS', 'POST']
      : session.test(path) ? ['PATCH', 'DELETE'] : null
    if (!methods) return res.sendStatus(404)
    if (!methods.includes(req.method)) return res.set('Allow', methods.join(', ')).sendStatus(405)
    const upstream = path.startsWith('/camera-lowlight/') && !configuredMedia ? lowlight ?? media : media
    if (!upstream) return res.status(503).json({ error: '媒体服务未配置' })
    return proxyRequest(req, res, upstream, '', undefined, mediaScope)
  })

  // Keep older bookmarks on this origin, including the assets loaded relative
  // to the legacy document. All API requests still pass the method allowlist.
  router.use('/legacy-open', (req, res) => {
    if (!legacyFiles.has(req.url.split('?')[0])) return res.sendStatus(404)
    if (!['GET', 'HEAD'].includes(req.method)) return res.sendStatus(405)
    if (!backend) return res.status(503).json({ error: 'M20 后端未配置' })
    return proxyRequest(req, res, backend, '', undefined, legacyScope)
  })
  router.get(['/route-tasks.html', '/internal.html', '/evidence-files.html'], (req, res) => {
    res.redirect(302, '/legacy-open' + req.url)
  })
}
