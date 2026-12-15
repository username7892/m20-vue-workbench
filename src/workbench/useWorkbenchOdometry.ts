import { poseExpiryMs } from './poseWindow.js'
import { shallowRef, watch, type Ref } from 'vue'

export interface WorkbenchOdometry {
  frame: string
  mapId: string | null
  mapRevision: string | null
  x: number
  y: number
  z: number
  yaw: number
  roll: number
  pitch: number
  receivedAt: number
}

export function useWorkbenchOdometry(enabled: Ref<boolean>) {
  const odometry = shallowRef<WorkbenchOdometry | null>(null)
  watch(enabled, (active, _, onCleanup) => {
    if (!active) return
    const stream = new EventSource('/api/workbench/odom')
    let expiry: ReturnType<typeof setTimeout> | undefined
    const clear = () => {
      clearTimeout(expiry)
      odometry.value = null
    }
    stream.onmessage = event => {
      try {
        const sample: WorkbenchOdometry = JSON.parse(event.data)
        if (![sample.x, sample.y, sample.z, sample.yaw, sample.roll, sample.pitch].every(Number.isFinite)) return clear()
        clearTimeout(expiry)
        odometry.value = { ...sample, receivedAt: Date.now() }
        expiry = setTimeout(clear, poseExpiryMs)
      } catch { clear() }
    }
    stream.onerror = clear
    onCleanup(() => {
      stream.onmessage = stream.onerror = null
      stream.close()
      clear()
    })
  }, { immediate: true })
  return odometry
}
