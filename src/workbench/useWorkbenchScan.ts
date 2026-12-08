import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { createMappingPointHistory } from './map/mappingPointHistory'

interface ScanFrame {
  frame: string
  topic: string
  mapId?: string
  mapRevision?: string
  coordinateFrame?: string
  count: number
  xyz: string
}

interface MappingPose {
  frame: 'mapping-pose'
  topic: '/SLAM_ODOM'
  coordinateFrame: string
  x: number; y: number; z: number
  roll: number; pitch: number; yaw: number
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
  const pose = shallowRef<MappingPose | null>(null)
  const history = createMappingPointHistory()
  const mappingPoints = shallowRef<Float32Array>()
  const mappingFrame = ref('')
  const status = ref('')
  watch(source, value => {
    if (value === 'mapping') {
      history.clear()
      mappingPoints.value = undefined
      mappingFrame.value = ''
    }
  })
  watch([enabled, mapId, source], ([active, id, selected], _, onCleanup) => {
    const sensorView = selected === 'mapping'
    if (!active || (!sensorView && !id)) return
    let expiry: ReturnType<typeof setTimeout> | undefined
    let poseExpiry: ReturnType<typeof setTimeout> | undefined
    status.value = sensorView ? '等待雷达实时点云…' : '等待与活动地图对齐的实时点云…'
    const stream = new EventSource('/api/workbench/scan?source=' + selected)
    const clear = () => {
      clearTimeout(expiry)
      latest.value = null
    }
    stream.onmessage = event => {
      try {
        const frame = JSON.parse(event.data) as ScanFrame | MappingPose
        if (frame.frame === 'mapping-pose' && frame.topic === '/SLAM_ODOM') {
          const sample = frame as MappingPose
          if (!sensorView || !sample.coordinateFrame || ![sample.x, sample.y, sample.z, sample.roll, sample.pitch, sample.yaw].every(Number.isFinite)) return
          pose.value = sample
          clearTimeout(poseExpiry)
          poseExpiry = setTimeout(() => { pose.value = null }, 2500)
          return
        }
        const cloud = frame as ScanFrame
        const validFrame = sensorView ? cloud.frame === (cloud.topic === mappingTopic ? 'mapping' : 'sensor') : cloud.frame === 'map' && cloud.mapId === id
          && cloud.mapRevision && (!mapRevision.value || mapRevision.value === cloud.mapRevision)
        if (!validFrame || !scanTopics[selected].includes(cloud.topic)
          || !Number.isSafeInteger(cloud.count) || cloud.count <= 0 || cloud.count > maxPoints
          || typeof cloud.xyz !== 'string' || cloud.xyz.length !== cloud.count * 16) return
        const bytes = Uint8Array.from(atob(cloud.xyz), char => char.charCodeAt(0))
        if (bytes.length !== cloud.count * 12) return
        const view = new DataView(bytes.buffer)
        const points = new Float32Array(cloud.count * 3)
        for (let i = 0; i < points.length; i++) {
          const value = view.getFloat32(i * 4, true)
          if (!Number.isFinite(value)) return
          points[i] = value
        }
        if (cloud.frame === 'mapping' && cloud.coordinateFrame) {
          if (mappingFrame.value !== cloud.coordinateFrame) {
            history.clear()
            mappingPoints.value = undefined
            mappingFrame.value = cloud.coordinateFrame
          }
          const accumulated = history.append(points)
          if (accumulated) mappingPoints.value = accumulated
        }
        latest.value = { revision: cloud.mapRevision, frame: cloud.frame, topic: cloud.topic, points }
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
      clearTimeout(poseExpiry)
      pose.value = null
      status.value = ''
    })
  }, { immediate: true })

  const scan = computed(() => {
    const frame = latest.value
    if (!frame || (mapRevision.value && mapRevision.value !== frame.revision)) return undefined
    return frame
  })
  const mappingPose = computed(() => pose.value && (!mappingFrame.value || pose.value.coordinateFrame === mappingFrame.value) ? pose.value : null)
  return { scan, status, mappingPose, mappingPoints }
}
