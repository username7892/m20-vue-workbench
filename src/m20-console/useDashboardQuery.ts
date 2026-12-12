import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { HttpError } from './api'
import { daysBefore, hasDetectionStats, rangeError, readDashboard, shanghaiToday, type DashboardSummary } from './dashboard'

export type AppliedRange = { view: string; from: string; to: string; page?: number }
type Location = { view: string; from: string | null; to: string | null; restorePage?: number }
type RequestTarget = AppliedRange & { page: number; action: '查询' | '刷新' | '翻页' }

export function useDashboardQuery(location: Location, applied: (range: AppliedRange) => void, accessLost: () => void) {
  // Editing the form must never change the active page, retry target or link dates.
  const from = ref('')
  const to = ref('')
  const data = shallowRef<DashboardSummary | null>(null)
  const pending = shallowRef<RequestTarget | null>(null)
  const failed = shallowRef<(RequestTarget & { outOfRange?: boolean }) | null>(null)
  const completed = shallowRef<RequestTarget | null>(null)
  const error = ref('')
  const dirty = computed(() => {
    const shown = data.value
    return shown && (from.value !== shown.from || to.value !== shown.to)
  })
  let controller: AbortController | undefined

  function cancel() {
    controller?.abort()
    controller = undefined
    pending.value = null
    failed.value = null
    error.value = ''
  }

  async function load(target: RequestTarget) {
    const { view, from: start, to: end, page } = target
    const active = pending.value
    if (active && active.view === view && active.from === start && active.to === end && active.page === page) return
    cancel()
    const invalid = rangeError(start, end)
    if (invalid) {
      error.value = invalid
      return
    }
    pending.value = target
    const current = controller = new AbortController()
    const timer = setTimeout(() => current.abort(), 15000)
    try {
      const result = await readDashboard(start, end, page, current.signal)
      if (controller !== current) return
      current.signal.throwIfAborted()
      // The summary supports partial results. The other views must have their
      // own required section before committing either data or navigation state.
      if (view === 'records' && result.taskIssue) {
        failed.value = { ...target, outOfRange: result.taskIssue.outOfRange }
        error.value = result.taskIssue.message
        return
      }
      if (view === 'alerts' && !hasDetectionStats(result)) throw new Error('本次未返回可用的检测统计')
      data.value = result
      completed.value = target
      if (view === 'records') applied({ view, from: start, to: end, page })
      else if (location.from !== start || location.to !== end) applied({ view, from: start, to: end })
    } catch (reason) {
      if (controller !== current) return
      if (reason instanceof HttpError && (reason.status === 401 || reason.status === 403)) {
        data.value = null
        completed.value = null
        accessLost()
      } else failed.value = target
      error.value = current.signal.aborted ? '读取超时' : reason instanceof Error ? reason.message : '统计读取失败'
    } finally {
      clearTimeout(timer)
      if (controller === current) {
        pending.value = null
        controller = undefined
      }
    }
  }

  function submit() {
    void load({ view: location.view, from: from.value, to: to.value, page: 0, action: '查询' })
  }

  function quick(days: number) {
    to.value = shanghaiToday()
    from.value = daysBefore(to.value, days - 1)
    submit()
  }

  function refresh(page?: number) {
    const shown = data.value
    if (!shown || pending.value) return
    void load({
      view: location.view, from: shown.from, to: shown.to,
      page: page ?? shown.tasks?.page ?? 0, action: page === undefined ? '刷新' : '翻页',
    })
  }

  function retry() {
    const target = failed.value
    if (!target) return
    const { outOfRange, ...request } = target
    void load(outOfRange ? { ...request, page: 0, action: '翻页' } : request)
  }

  watch([() => location.view, () => location.from, () => location.to], ([view, start, end], [previousView]) => {
    // The parent echoes a successful query through replaceState. Keep any newer draft.
    if (previousView === view && data.value && data.value.from === start && data.value.to === end) return
    data.value = null
    completed.value = null
    const fallback = start == null && end == null ? shanghaiToday() : ''
    from.value = start ?? fallback
    to.value = end ?? fallback
    const restore = location.restorePage
    const page = view === 'records' && start && end && typeof restore === 'number' && Number.isSafeInteger(restore) && restore >= 0
      ? restore : 0
    void load({ view, from: from.value, to: to.value, page, action: page > 0 ? '翻页' : '查询' })
  }, { immediate: true })
  onBeforeUnmount(cancel)

  return { from, to, data, pending, failed, completed, dirty, error, submit, quick, refresh, retry }
}
