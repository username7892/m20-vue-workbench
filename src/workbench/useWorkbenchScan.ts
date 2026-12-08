import { computed, ref, shallowRef, watch, type Ref } from 'vue'

interface ScanFrame {
  frame: string
  topic: string
  mapId?: string
  mapRevision?: string
  count: number
  xyz: string
}

const maxPoints = 10_000
const mappingTopic = '/SLAM_ALIGNED_POINTS'
const scanTopics = {
  lidar: ['/LIDAR/POINTS'],
  aligned: ['/ALIGNED_POINTS'],
  mapping: [mappingTopic, '/LIDAR/POINTS', '/CLOUD_REGISTERED_BODY', '/LOC_BODY_POINTS'],
}

export function useWorkbenchScan(enabled: Ref<boolean>, mapId: Ref<string>, mapRevision: Ref<string | undefined>, source: Ref<keyof typeof scanTopics>) {
  const latest = shallowRef<{ revision?: string; frame: string; topic: string; points: Float32Array } | null>(null)
  const status = ref('')
  watch([enabled, mapId, source], ([active, id, selected], _, onCleanup) => {
    const sensorView = selected === 'mapping'
    if (!active || (!sensorView && !id)) return
    let expiry: ReturnType<typeof setTimeout> | undefined
    status.value = sensorView ? '等待雷达实时点云…' : '等待与活动地图对齐的实时点云…'
    const stream = new EventSource('/api/workbench/scan?source=' + selected)
    const clear = () => {
      clearTimeout(expiry)
      latest.value = null
    }
    stream.onmessage = event => {
      try {
        const frame: ScanFrame = JSON.parse(event.data)
        const validFrame = sensorView ? frame.frame === (frame.topic === mappingTopic ? 'mapping' : 'sensor') : frame.frame === 'map' && frame.mapId === id
          && frame.mapRevision && (!mapRevision.value || mapRevision.value === frame.mapRevision)
        if (!validFrame || !scanTopics[selected].includes(frame.topic)
          || !Number.isSafeInteger(frame.count) || frame.count <= 0 || frame.count > maxPoints
          || typeof frame.xyz !== 'string' || frame.xyz.length !== frame.count * 16) return
        const bytes = Uint8Array.from(atob(frame.xyz), char => char.charCodeAt(0))
        if (bytes.length !== frame.count * 12) return
        const view = new DataView(bytes.buffer)
        const points = new Float32Array(frame.count * 3)
        for (let i = 0; i < points.length; i++) {
          const value = view.getFloat32(i * 4, true)
          if (!Number.isFinite(value)) return
          points[i] = value
        }
        latest.value = { revision: frame.mapRevision, frame: frame.frame, topic: frame.topic, points }
        status.value = ''
        clearTimeout(expiry)
        expiry = setTimeout(() => {
          clear()
          status.value = '实时点云暂未更新'
        }, 2500)
      } catch { /* Ignore incomplete frames and keep waiting for a valid scan. */ }
    }
    stream.onerror = () => {
      clear()
      status.value = sensorView ? '暂未收到雷达点云，正在重试…' : '暂未收到可对齐的点云，正在重试…'
    }
    onCleanup(() => {
      stream.close()
      clear()
      status.value = ''
    })
  }, { immediate: true })

  const scan = computed(() => {
    const frame = latest.value
    if (!frame || (mapRevision.value && mapRevision.value !== frame.revision)) return undefined
    return frame
  })
  return { scan, status }
}
