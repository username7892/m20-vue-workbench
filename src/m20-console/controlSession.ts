import { reactive } from 'vue'
import { request, requestId } from './api'
import type { Resource } from './polling'
import type { Health } from './types'

export type ReadScope = 'paused' | 'map' | 'full'

const stopKey = 'm20-v2-soft-stop'
function lastStop() {
  const empty = { pending: false, error: '', message: '', lastRequest: '' }
  try {
    const item = JSON.parse(sessionStorage.getItem(stopKey) || 'null')
    if (!item || typeof item.lastRequest !== 'string') return empty
    return {
      ...empty, lastRequest: item.lastRequest,
      error: item.pending ? '上次停止结果未知，请观察设备并使用现场急停。' : String(item.error || ''),
      message: String(item.message || ''),
    }
  } catch { return empty }
}

// Preflight checks are revocable. Already dispatched writes keep their receipt
// and settle independently, even after the originating view has unmounted.
export function createControlSession(health: Resource<Health>, initialScope: ReadScope) {
  const state = reactive({
    scope: initialScope,
    actionEpoch: 0,
    stopState: lastStop(),
    picking: false,
  })
  function invalidateOperations() { state.actionEpoch++ }
  function beginOperation() {
    const epoch = ++state.actionEpoch
    const allowed = !blocked()
    return () => allowed && epoch === state.actionEpoch && !blocked()
  }
  function blocked() { return state.scope === 'paused' || state.stopState.pending }
  function persistStop() {
    // A storage failure must never prevent a stop request.
    try { sessionStorage.setItem(stopKey, JSON.stringify(state.stopState)) } catch { /* in memory only */ }
  }
  async function softStop() {
    const stop = state.stopState
    if (blocked() || health.data?.controlEnabled === false) return
    invalidateOperations()
    const key = requestId()
    Object.assign(stop, { pending: true, error: '', message: '', lastRequest: key })
    persistStop()
    try {
      const reply = await request<{ accepted: boolean; rawErrorCode?: string | null }>('/api/robot/actions', {
        method: 'POST', headers: { 'X-Request-Id': key }, body: JSON.stringify({ action: 'SOFT_STOP' }),
      })
      if (typeof reply?.accepted !== 'boolean') throw new Error('停止响应格式异常')
      if (reply.accepted) stop.message = '停止请求已接受，请观察设备反馈。现场仍需确认设备是否停止。'
      else stop.error = `停止请求被拒绝：${reply.rawErrorCode || '后端未提供原因'}。请观察设备并使用现场急停。`
    } catch (reason) {
      stop.error = `${reason instanceof Error ? reason.message : String(reason)}。停止结果未知，请观察设备并使用现场急停。`
    } finally {
      stop.pending = false
      persistStop()
    }
  }
  function setPicking(value: boolean) { state.picking = value }
  return Object.assign(state, { invalidateOperations, beginOperation, blocked, softStop, setPicking })
}
