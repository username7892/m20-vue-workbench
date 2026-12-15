import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import express from 'express'

const workspaceScope = {
  pathPrefix: '/api/m20',
  upstreamPathPrefix: '/api',
  cookiePrefix: 'quadpatrol_m20_'
}
const upstreamHeaderTimeout = 150_000
const hopByHop = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade'
])
const methodsByPath = new Map([
  ['/system/health', ['GET']],
  ['/system/video', ['GET']],
  ['/detections', ['GET']],
  ['/detection/front/video', ['GET']],
  ['/detection/rear/video', ['GET']],
  ['/detection/lowlight/video', ['GET']],
  ['/map/available', ['GET']],
  ['/map/metadata', ['GET']],
  ['/map/image', ['GET']],
  ['/internal/session', ['GET']],
  ['/internal/operations', ['POST']],
  ['/robot/status', ['GET']],
  ['/routes', ['GET', 'POST']],
  ['/tasks', ['POST']],
  ['/tasks/active', ['GET']],
  ['/patrol/schedule', ['GET']]
])
const mapIdPattern = '[A-Za-z0-9][A-Za-z0-9._-]{0,127}'
const taskIdPattern = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}'
const dynamicPaths = [
  [new RegExp('^/map/point-cloud/' + mapIdPattern + '$'), ['GET']],
  [new RegExp('^/map/selected/' + mapIdPattern + '$'), ['PUT']],
  [/^\/routes\/[^/]+$/, ['PUT']],
  [new RegExp('^/tasks/' + taskIdPattern + '$'), ['GET']],
  [new RegExp('^/tasks/' + taskIdPattern + '/cancel$'), ['POST']]
]
const mapOperations = new Set(['START', 'SAVE', 'SWITCH', 'RELOCATE'])
const mapOperationJson = express.json({ limit: '4kb' })

function forwardHeaders(source) {
  const connectionHeaders = new Set(String(source.connection || '').toLowerCase().split(',').map(name => name.trim()))
  return Object.fromEntries(Object.entries(source).filter(([name]) => !hopByHop.has(name) && !connectionHeaders.has(name)))
}

function scopeCookie(value, scope) {
  const [cookie, ...attributes] = value.split(';')
  const scoped = attributes.map(attribute => attribute.trim()).filter(attribute => !/^(path|domain)=/i.test(attribute))
  return [scope.cookiePrefix + cookie, 'Path=' + scope.pathPrefix, ...scoped].join('; ')
}

function upstreamCookies(value, cookiePrefix) {
  return String(value || '').split(';').map(cookie => cookie.trim())
    .filter(cookie => cookie.startsWith(cookiePrefix)).map(cookie => cookie.slice(cookiePrefix.length)).join('; ')
}

export function requestPath(url) {
  const segments = url.split('?')[0].split('/').map(segment => decodeURIComponent(segment))
  if (segments[0] !== '' || segments.slice(1).some(segment =>
    !segment || segment === '.' || segment === '..' || /[/\\;?#%\u0000-\u001f\u007f]/.test(segment))) {
    throw new Error('M20 接口路径无效')
  }
  return segments.join('/')
}

function responseLocation(value, upstream, scope, requestUrl) {
  try {
    const url = new URL(value, new URL(scope.upstreamPathPrefix + requestUrl, upstream))
    if (url.origin === upstream.origin && url.pathname.startsWith(scope.upstreamPathPrefix + '/')) {
      return scope.pathPrefix + url.pathname.slice(scope.upstreamPathPrefix.length) + url.search + url.hash
    }
  } catch {
    // Unknown targets must not take the browser outside the workbench.
  }
  return null
}

export function backendOrigin(value, envName = 'M20_BACKEND_URL') {
  if (!value) return null
  const invalidOrigin = `${envName} 必须是 HTTP(S) 服务地址，例如 http://127.0.0.1:8080`
  let origin
  try {
    origin = new URL(value)
  } catch {
    throw new Error(invalidOrigin)
  }
  if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password ||
    origin.pathname !== '/' || origin.search || origin.hash) throw new Error(invalidOrigin)
  return origin
}

export function proxyRequest(req, res, upstream, platformToken, payload, scope = workspaceScope) {
  const headers = forwardHeaders(req.headers)
  for (const name of Object.keys(headers)) {
    if (name === 'host' || name === 'cookie' || name === 'x-api-token' || name === 'forwarded' ||
      name.startsWith('x-forwarded-')) delete headers[name]
  }
  if (platformToken && headers.authorization === 'Bearer ' + platformToken) delete headers.authorization
  const cookies = upstreamCookies(req.headers.cookie, scope.cookiePrefix)
  if (scope.anonymous) delete headers.authorization
  else if (cookies) headers.cookie = cookies
  if (payload) {
    delete headers['content-encoding']
    headers['content-length'] = payload.length
  }

  const send = upstream.protocol === 'https:' ? httpsRequest : httpRequest
  const request = send(upstream, { method: req.method, path: scope.upstreamPathPrefix + req.url, headers }, response => {
    clearTimeout(timeout)
    if (scope.onMissing && [204, 404].includes(response.statusCode)) {
      response.on('error', () => {})
      response.resume()
      if (!res.destroyed) scope.onMissing(req, res)
      return
    }
    const responseHeaders = forwardHeaders(response.headers)
    for (const name of Object.keys(responseHeaders)) {
      if (name.startsWith('access-control-')) delete responseHeaders[name]
    }
    if (responseHeaders.location) {
      const location = responseLocation(responseHeaders.location, upstream, scope, req.url)
      if (!location) {
        response.resume()
        return res.status(502).json({ error: '上游返回了工作台范围以外的地址' })
      }
      responseHeaders.location = location
    }
    if (scope.anonymous) delete responseHeaders['set-cookie']
    if (responseHeaders['set-cookie']) responseHeaders['set-cookie'] = responseHeaders['set-cookie'].map(value => scopeCookie(value, scope))

    response.on('error', error => res.destroy(error))
    res.writeHead(response.statusCode, responseHeaders)
    res.flushHeaders()
    response.pipe(res)
  })

  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    request.destroy(new Error('M20 上游响应超时'))
  }, scope.timeout ?? upstreamHeaderTimeout)
  timeout.unref()

  request.on('error', error => {
    clearTimeout(timeout)
    if (res.destroyed) return
    if (res.headersSent) {
      res.destroy(error)
      return
    }
    res.status(timedOut ? 504 : 502).json({
      success: false,
      error: scope.unavailable || (timedOut ? 'M20 上游响应超时' : '无法连接 M20 后端')
    })
  })
  req.on('error', error => request.destroy(error))
  req.on('aborted', () => request.destroy())
  res.on('close', () => {
    clearTimeout(timeout)
    if (!res.writableFinished) request.destroy()
  })
  if (payload) request.end(payload)
  else req.pipe(request)
}

export function createM20WorkspaceProxy(origin, platformToken = '') {
  const upstream = backendOrigin(origin)

  return (req, res, next) => {
    let pathname
    try {
      pathname = requestPath(req.url)
    } catch {
      return res.status(400).json({ success: false, error: 'M20 接口路径无效' })
    }

    const methods = methodsByPath.get(pathname) || dynamicPaths.find(([pattern]) => pattern.test(pathname))?.[1]
    if (!methods) return res.status(404).json({ success: false, error: 'M20 工作台接口不存在' })
    if (!methods.includes(req.method)) {
      return res.set('Allow', methods.join(', ')).status(405).json({ success: false, error: 'M20 工作台接口不支持此方法' })
    }
    if (!upstream) return res.status(503).json({ success: false, error: 'M20 后端未配置' })

    if (pathname !== '/internal/operations') return proxyRequest(req, res, upstream, platformToken)
    return mapOperationJson(req, res, error => {
      if (error) return next(error)
      if (!mapOperations.has(req.body?.operation)) {
        return res.status(400).json({ success: false, error: '工作台仅支持开始建图、停止保存、切换地图和重定位' })
      }
      return proxyRequest(req, res, upstream, platformToken, Buffer.from(JSON.stringify(req.body)))
    })
  }
}
