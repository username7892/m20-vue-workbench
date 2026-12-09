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
