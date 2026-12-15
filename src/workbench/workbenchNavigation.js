export const m20Views = Object.freeze({
  'm20-tasks': 'tasks', 'm20-settings': 'settings',
  overview: 'overview', maps: 'maps', records: 'records', alerts: 'alerts',
  robots: 'robots', rfid: 'rfid', personnel: 'personnel',
})
const localViews = new Set(['workbench', 'video', 'tasks', 'simulation-tasks', 'settings', 'simulation'])
const ownedKeys = ['view', 'route', 'run', 'edit', 'focus', 'mode', 'panel', 'from', 'to', 'metric', 'returnView']

export function isDashboardView(view) {
  return view === 'overview' || view === 'records' || view === 'alerts'
}

// Page selection belongs to a single browser entry, never to a shared URL.
export function recordPageOnReturn(section, state) {
  const saved = state?.m20Records
  if (section.view !== 'records' || !section.from || !section.to ||
    saved?.from !== section.from || saved.to !== section.to) return 0
  return Number.isSafeInteger(saved.page) && saved.page >= 0 ? saved.page : 0
}

export function sectionHistoryState(state, position, records) {
  const next = { ...state, m20Position: position }
  delete next.m20Records
  if (records && Number.isSafeInteger(records.page) && records.page >= 0) {
    next.m20Records = { from: records.from, to: records.to, page: records.page }
  }
  return next
}

function alertMetric(view, metric) {
  return view === 'alerts' && (metric === 'helmet' || metric === 'rfid') ? metric : ''
}

export function sectionUrl(href, id, { editorId, mode, panel, focus, from, to, metric, returnView } = {}) {
  const url = new URL(href)
  const query = url.searchParams
  for (const key of ownedKeys) query.delete(key)
  if (id === 'm20' || id === 'workbench') return url
  query.set('view', id)
  if (isDashboardView(id)) {
    if (from != null) query.set('from', from)
    if (to != null) query.set('to', to)
    if (alertMetric(id, metric)) query.set('metric', metric)
  }
  if (editorId && ['m20-tasks', 'tasks', 'simulation-tasks'].includes(id)) query.set('route', editorId)
  if (id === 'video' && returnView === 'simulation') query.set('returnView', 'simulation')
  if (id === 'video' && focus === 'detection') query.set('focus', focus)
  if (id === 'm20-tasks') {
    query.set('run', '1')
    if (focus === 'dock') query.set('focus', focus)
    if (panel === 'schedule' || panel === 'routes') query.set('panel', panel)
    if (mode === 'CHARGE') query.set('mode', mode)
  }
  return url
}

export function readSection(href) {
  let url = new URL(href)
  let view = url.searchParams.get('view')
  if (view === 'm20') url = sectionUrl(href, 'workbench')
  const query = url.searchParams
  if (!localViews.has(view) && !Object.hasOwn(m20Views, view)) view = 'workbench'
  if (view === 'm20-tasks' && query.get('run') !== '1') view = 'tasks'
  if (!isDashboardView(view) && (query.has('from') || query.has('to'))) {
    query.delete('from')
    query.delete('to')
  }
  // Only a completely absent range defaults to today. Let the form validate partial links.
  const hasRange = query.has('from') || query.has('to')
  const metric = alertMetric(view, query.get('metric'))
  if (!metric && query.has('metric')) query.delete('metric')
  const task = view === 'm20-tasks'
  const dock = task && query.get('focus') === 'dock'
  const panel = task && ['schedule', 'routes'].includes(query.get('panel')) ? query.get('panel') : ''
  const charge = task && query.get('mode') === 'CHARGE'
  const conflict = [dock, panel, charge].filter(Boolean).length > 1
  return {
    href: url.href, view, editorId: ['m20-tasks', 'tasks', 'simulation-tasks'].includes(view) ? query.get('route') || '' : '',
    from: hasRange ? query.get('from') ?? '' : null, to: hasRange ? query.get('to') ?? '' : null, metric,
    focusDock: dock, panel: dock ? '' : panel, mode: !dock && !panel && charge ? 'CHARGE' : 'PATROL',
    returnView: view === 'video' && query.get('returnView') === 'simulation' ? 'simulation' : 'workbench',
    detection: view === 'video' && query.get('focus') === 'detection',
    conflict: conflict ? '链接同时指定了多种操作，已优先打开' + (dock ? '桩位核对' : panel === 'schedule' ? '周期计划' : '路线编辑') + '。请重新核对。' : '',
  }
}

// Map acknowledgements must go through CurrentMapPicker, even when another
// operation also needs review. Never route based on a localized message.
export function reviewTarget(store, switching, routeId) {
  const workbench = tab => ({ id: 'workbench', tab })
  const task = options => ({ id: 'm20-tasks', options })
  if (switching || store.trackedMapSwitch()) return workbench('navigation')
  if (store.directOperation.uncertain || store.directOperation.pending) {
    const kind = store.directOperation.kind
    if (['START', 'SAVE'].includes(kind)) return workbench('mapping')
    if (['STAND_UP', 'LIE_DOWN'].includes(kind)) return workbench('manual')
    return workbench('navigation')
  }
  const settings = store.settingsOperation
  if (settings.uncertain || settings.pending) {
    if (settings.kind === 'detection') return { id: 'm20-settings' }
    if (['scan', 'rfid'].includes(settings.kind)) return { id: 'rfid' }
  }
  const config = store.configuration
  if (config.uncertain || config.pending) {
    if (config.scope === 'routes') return task({ panel: 'routes', editorId: routeId })
    if (config.scope === 'map-preview') return { id: 'maps' }
    if (config.scope === 'dock-coordinates' || config.scope.startsWith('dock:')) return task({ focus: 'dock', editorId: routeId })
    if (config.scope !== 'schedule') return { id: 'overview' }
    return task({ panel: 'schedule' })
  }
  if (store.pendingLaunch) return workbench('navigation')
  return task({ panel: 'schedule' })
}
