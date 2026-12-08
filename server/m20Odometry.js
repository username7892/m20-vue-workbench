import { readFileSync } from 'node:fs'
import { createM20RosStream } from './m20RosStream.js'

const subscriber = readFileSync(new URL('./readM20Odometry.sh', import.meta.url), 'utf8')

export function createM20OdometryStream(env) {
  return createM20RosStream(env, {name: 'ODOM', subscriber})
}
