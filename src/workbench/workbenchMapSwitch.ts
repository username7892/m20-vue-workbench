import { shallowRef } from 'vue'

interface MapSwitchRequest {
  id: string
  requestedAt: number
  verificationAt?: number
  accepted?: boolean
  activatingSavedMap?: boolean
}

const key = 'm20-workbench-map-switch'
const validTimestamp = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0
function restore(): MapSwitchRequest | null {
  try {
    const item = JSON.parse(sessionStorage.getItem(key) || 'null')
    if (typeof item?.id === 'string' && item.id && validTimestamp(item.requestedAt)
      && (item.verificationAt === undefined || validTimestamp(item.verificationAt))
      && (item.accepted === undefined || typeof item.accepted === 'boolean')) return item
  } catch { /* Unreadable session records are handled by the direct-control lock. */ }
  return null
}

export const mapSwitchRequest = shallowRef(restore())
export const mapSwitchSending = shallowRef(false)

export function rememberMapSwitch(item: MapSwitchRequest | null, requireStorage = false) {
  try {
    if (item) sessionStorage.setItem(key, JSON.stringify(item))
    else sessionStorage.removeItem(key)
  } catch {
    if (requireStorage) return false
  }
  mapSwitchRequest.value = item
  return true
}

/** Both map views leave the switch pending until the two map sources agree. */
export async function applyMapSwitch(
  store: ReturnType<typeof import('../m20-console/store').createConsoleStore>,
  id: string,
  activatingSavedMap = false,
) {
  if (!id || mapSwitchRequest.value || mapSwitchSending.value || store.trackedMapSwitch()) {
    throw new Error('请先在实时工作台核对上次切图结果')
  }
  const blocked = store.mapOperationBlock('SWITCH', id)
  if (blocked) throw new Error(blocked)
  const item = { id, requestedAt: Date.now(), activatingSavedMap }
  if (!rememberMapSwitch(item, true)) throw new Error('无法保存切图记录，已阻止下发')
  mapSwitchSending.value = true
  try {
    const accepted = await store.mapOperation('SWITCH', id, undefined, true)
    if (accepted || store.trackedMapSwitch() === id) {
      rememberMapSwitch({ ...item, accepted: accepted === true, verificationAt: Date.now() })
    } else rememberMapSwitch(null)
    return accepted === true
  } finally {
    mapSwitchSending.value = false
  }
}
