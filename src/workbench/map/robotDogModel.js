import { AxesHelper, BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial } from 'three'

export function createRobotDogModel({ accent = 0xffa45c, emissive = 0xb84910, axes = false } = {}) {
  const group = new Group()
  const body = new MeshStandardMaterial({ color: 0x1e293b, metalness: .45, roughness: .35 })
  const trim = new MeshStandardMaterial({ color: accent, emissive, emissiveIntensity: .45, metalness: .3, roughness: .3 })
  const legs = new MeshStandardMaterial({ color: 0x475569, metalness: .4, roughness: .5 })
  trim.userData.appearanceRole = 'robot'

  const torso = new Mesh(new BoxGeometry(.56, .24, .14), body)
  torso.position.z = .28
  const plate = new Mesh(new BoxGeometry(.42, .18, .02), trim)
  plate.position.z = .36
  const front = new Mesh(new BoxGeometry(.12, .16, .11), trim)
  front.position.set(.30, 0, .30)
  const lidar = new Mesh(new CylinderGeometry(.055, .055, .06, 18), trim)
  lidar.rotation.x = Math.PI / 2
  lidar.position.set(.15, 0, .40)
  group.add(torso, plate, front, lidar)

  for (const [x, y] of [[.20, .13], [.20, -.13], [-.20, .13], [-.20, -.13]]) {
    const leg = new Mesh(new CylinderGeometry(.025, .02, .26, 8), legs)
    leg.rotation.x = Math.PI / 2
    leg.position.set(x, y, .14)
    group.add(leg)
  }

  if (axes) {
    const localAxes = new AxesHelper(.55)
    localAxes.position.z = .02
    group.add(localAxes)
  }
  return group
}
