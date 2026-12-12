import { computed, inject, onBeforeUnmount, onMounted, onScopeDispose, provide, reactive, watch, type InjectionKey } from 'vue'
import { HttpError, request } from './api'
import { consoleKey, type createConsoleStore } from './store'

type Kind = 'detection' | 'rfid'
type ConsoleStore = ReturnType<typeof createConsoleStore>
type Values = Record<string, boolean>
type Reading = { values: Values; ready?: Values; serverManaged?: boolean }
const detection = [
  { key: 'yolo', name: '平台检测总开关', testId: 'yolo-gate' },
  { key: 'front', name: '前摄检测门控', testId: 'camera-front' },
  { key: 'rear', name: '后摄检测门控', testId: 'camera-rear' },
  { key: 'lowlight', name: '微光检测门控', testId: 'camera-lowlight' },
]
const automatic = [{ key: 'enabled', name: '自动 RFID 扫描', testId: 'auto-rfid' }]

function flag(value: unknown, field: string): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || typeof (value as Record<string, unknown>)[field] !== 'boolean') {
    throw new Error('响应字段缺失或类型错误，请重新读取')
  }
  return (value as Values)[field]!
}

function cameras(value: unknown) {
  return { front: flag(value, 'front'), rear: flag(value, 'rear'), lowlight: flag(value, 'lowlight') }
}

function readProblem(error: unknown) {
  if (error instanceof HttpError) {
    if (error.status === 403) return '当前账号无读取权限（HTTP 403）'
    return '服务返回 HTTP ' + error.status + '，请稍后重新读取'
  }
  if (error instanceof Error && error.message.startsWith('请求超时')) return '请求超时，请重新读取'
  if (error instanceof TypeError) return '无法连接服务，请检查连接后重新读取'
  return '响应字段缺失或格式无效，请重新读取'
}

function parseReading(kind: Kind, raw: unknown): Reading {
  if (kind === 'rfid') {
    return { values: { enabled: flag(raw, 'enabled') }, serverManaged: flag(raw, 'serverManaged') }
  }
  const yolo = flag(raw, 'yolo')
  const data = raw as Record<string, unknown>
  return { values: { yolo, ...cameras(data.cameras) }, ready: cameras(data.detectorReady) }
}

function createDraft(store: ConsoleStore, kind: Kind) {
  const isDetection = kind === 'detection'
  const fields = isDetection ? detection : automatic
  const endpoint = isDetection ? '/api/detections/armed' : '/api/rfid/auto-scan'
  const title = isDetection ? '检测设置' : '自动扫描设置'
  const initial = () => ({
    base: {} as Values, edit: {} as Values, latest: null as Reading | null,
    readAt: 0, reading: '' as '' | 'auto' | 'manual' | 'preflight',
    writing: false, readError: '', error: '', message: '', mismatch: false, now: Date.now(),
  })
  const state = reactive(initial())
  const changed = computed(() => fields.filter(({key}) => state.base[key] !== state.edit[key]))
  const count = computed(() => changed.value.filter(({key}) => state.edit[key] !== state.latest?.values[key]).length)
  const same = (a: Values, b: Values) => fields.every(({key}) => a[key] === b[key])
  const conflict = computed(() => state.mismatch || Boolean(changed.value.length && state.latest &&
    !same(state.base, state.latest.values) && !same(state.edit, state.latest.values)))
  const blocked = computed(() => {
    void state.now
    if (state.latest?.serverManaged) return '当前由后台管理，自动 RFID 扫描仅供查看。'
    return store.settingsBlock(kind)
  })
  const disabled = computed(() => !state.latest || !!state.reading || !!state.readError || state.writing
    || conflict.value || !!blocked.value)
  const canApply = computed(() => !disabled.value && count.value > 0)
  let active = false
  let session = 0
  let identity = 0
  let controller: AbortController | undefined
  let waiting = false

  function resetFeedback() {
    state.message = ''
    state.error = ''
  }

  function adopt(values: Values) {
    state.base = { ...values }
    state.edit = { ...values }
    state.mismatch = false
  }

  // Only compare editable flags. Readiness can change independently of a gate.
  function merge(next: Reading) {
    const hadEdits = Boolean(changed.value.length)
    if (!hadEdits || same(next.values, state.edit)) {
      if (hadEdits) {
        resetFeedback()
        state.message = '当前设置已与草稿一致。'
      } else if (!same(next.values, state.base)) resetFeedback()
      adopt(next.values)
    }
    state.latest = next
    state.readAt = Date.now()
    state.readError = ''
  }

  function update(key: string, value: boolean) {
    if (disabled.value || !fields.some(field => field.key === key)) return
    state.edit[key] = value
    resetFeedback()
  }

  function resolve(keepLocal: boolean) {
    const current = state.latest
    if (state.reading || state.writing || !current || (keepLocal && (current.serverManaged || state.readError))) return
    if (!keepLocal && !window.confirm(state.readError
      ? '当前设置未核实，确定放弃本地修改并恢复上次读取的值吗？'
      : '确定放弃本地修改并恢复当前生效值吗？')) return
    const merged = { ...current.values }
    if (keepLocal) {
      for (const {key} of changed.value) merged[key] = state.edit[key]!
    }
    adopt(current.values)
    state.edit = merged
    resetFeedback()
  }

  async function read(mode: 'auto' | 'manual' | 'preflight') {
    if (!active || state.writing || store.settingsOperation.pending || state.reading === 'preflight') return false
    if (mode === 'auto' && state.reading) return false
    controller?.abort()
    const reader = controller = new AbortController()
    const version = mode === 'manual' ? store.beginSettingsRead(kind) : null
    state.reading = mode
    try {
      const raw = await request(endpoint, { signal: reader.signal })
      if (reader.signal.aborted) return false
      const next = parseReading(kind, raw)
      if (mode === 'manual') store.confirmSettingsRead(kind, raw, version)
      else store.observeSettingsRead(kind, raw)
      merge(next)
      return true
    } catch (err) {
      if (reader.signal.aborted) return false
      store.observeSettingsRead(kind, null)
      state.readError = '无法核实' + title + ' · ' + readProblem(err)
      if (err instanceof HttpError && err.status === 401) store.settingsUnauthorized()
      return false
    } finally {
      if (controller === reader) {
        state.reading = ''
        controller = undefined
      }
    }
  }

  async function apply() {
    if (!active || !canApply.value) return
    const current = session
    const snapshot = { ...state.edit }
    const previous = store.settingsOperation.version
    resetFeedback()
    if (!await read('preflight') || current !== session || !active || !canApply.value) return
    // A read can outlive the conditions that allowed the button click.
    if (previous !== store.settingsOperation.version || !same(snapshot, state.edit) || store.settingsBlock(kind)) {
      state.error = '操作状态已变化，本次未提交。请重新核对。'
      return
    }
    const payload = isDetection ? { yolo: snapshot.yolo, cameras: cameras(snapshot) } : { enabled: snapshot.enabled }
    const owner = identity
    state.writing = true
    try {
      const action = store.writeSettings(kind, payload)
      const { requestId, version } = store.settingsOperation
      const result = await action
      if (owner !== identity || requestId !== store.settingsOperation.requestId || version !== store.settingsOperation.version) return
      const feedback = store.settingsFeedback[kind]
      if (!result) {
        if (!store.settingsOperation.uncertain) state.error = feedback.error || '本次未提交，请重新核对。'
        return
      }
      const next = parseReading(kind, result)
      state.latest = next
      state.readAt = Date.now()
      if (same(snapshot, next.values)) {
        adopt(next.values)
        if (!next.serverManaged) state.message = feedback.message || title + '已应用。'
      } else {
        state.mismatch = true
        state.error = feedback.error || '服务端返回值与提交不同，请核对后再应用。'
      }
    } catch (err) {
      if (owner === identity) state.error = err instanceof Error ? err.message : String(err)
    } finally {
      if (owner === identity) state.writing = false
    }
  }

  function activate() {
    active = true
    waiting = state.writing || store.settingsOperation.pending
    if (!waiting) void read('auto')
  }

  function deactivate() {
    session++
    active = false
    waiting = false
    if (state.reading === 'preflight') state.message = '已取消应用前核对，本次未提交。'
    controller?.abort()
    controller = undefined
    state.reading = ''
  }

  // Leaving only cancels reads. A dispatched write is owned by the outer console.
  watch(() => state.writing || store.settingsOperation.pending, pending => {
    if (!pending && active && waiting) {
      // Returning from a paused page during a write skips the active task read.
      if (store.task.stale) void store.refreshFresh()
      activate()
    }
  })

  function clear(reason = '会话已变化，请重新读取设置。') {
    identity++
    const reopen = active
    deactivate()
    Object.assign(state, initial())
    if (reopen) {
      active = true
      state.readError = reason
    }
  }

  return reactive({ state, fields, title, count, conflict, blocked, disabled, canApply,
    activate, deactivate, clear, update, resolve, reload: () => read('manual'), recheck: () => read('auto'), apply })
}

const draftsKey: InjectionKey<Record<Kind, ReturnType<typeof createDraft>>> = Symbol('settings-drafts')

export function useSettingsDrafts() {
  const store = inject(consoleKey)!
  const drafts = { detection: createDraft(store, 'detection'), rfid: createDraft(store, 'rfid') }
  provide(draftsKey, drafts)
  function leave(event: BeforeUnloadEvent) {
    event.preventDefault()
    event.returnValue = true
  }
  watch(() => Boolean(drafts.detection.count || drafts.rfid.count), (dirty, _, onCleanup) => {
    if (!dirty) return
    window.addEventListener('beforeunload', leave)
    onCleanup(() => window.removeEventListener('beforeunload', leave))
  }, { flush: 'sync' })
  onScopeDispose(() => {
    drafts.detection.deactivate()
    drafts.rfid.deactivate()
  })
  function clear(reason?: string) {
    drafts.detection.clear(reason)
    drafts.rfid.clear(reason)
  }
  watch(() => store.settingsUnauthorizedVersion, () => {
    clear('登录已失效，请重新登录后读取设置。')
  }, { flush: 'sync' })
  return { clear }
}

export function useSettingsForm(kind: Kind) {
  const form = inject(draftsKey)![kind]
  onMounted(form.activate)
  onBeforeUnmount(form.deactivate)
  return form
}

export function useSettingsRecheck() {
  const drafts = inject(draftsKey)!
  return (kind: Kind) => drafts[kind].recheck()
}
