import * as THREE from 'three'
import { createInspectionRouteLabels } from './inspectionRouteLabels.js'

const lineRadius = 0.12
const markerRadius = 0.36
const markerBorderRadius = 0.44
const cylinderAxis = new THREE.Vector3(0, 1, 0)

function pointPosition(point) {
  if (!Number.isFinite(point?.x) || !Number.isFinite(point.y)) return null
  return new THREE.Vector3(point.x, point.y, Number.isFinite(point.z) ? point.z : 0)
}

function overlayMaterial(color) {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    fog: false,
    toneMapped: false
  })
}

function makeRouteLayer(segmentColor, markerColor, renderOrder) {
  return {
    renderOrder,
    segmentMaterial: overlayMaterial(segmentColor),
    markerMaterial: overlayMaterial(markerColor),
    segments: null,
    markers: null,
    segmentCount: 0,
    markerCount: 0
  }
}

function clampFraction(value) {
  return Number.isFinite(value) ? THREE.MathUtils.clamp(value, 0, 1) : 0
}

function collectSites(route, visitedPoints, completed) {
  const sites = new Map()
  for (const [index, position] of route.entries()) {
    if (!position) continue
    const key = `${position.x},${position.y}`
    const visited = visitedPoints ? visitedPoints[index] === true : index < completed
    let site = sites.get(key)
    if (!site) {
      site = { position, entries: [], visited: false }
      sites.set(key, site)
    }
    site.entries.push({ number: index + 1, visited })
    site.visited ||= visited
  }
  return sites
}

export function createInspectionRoute3D() {
  const group = new THREE.Group()
  group.name = 'inspection-route'
  group.renderOrder = 4

  const segmentGeometry = new THREE.CylinderGeometry(1, 1, 1, 10)
  const markerGeometry = new THREE.OctahedronGeometry(1)
  const markerBorderMaterial = overlayMaterial(0xf8fafc)
  const labels = createInspectionRouteLabels(group, markerBorderRadius)

  // A returning route can overlap its outgoing path. Draw the visited layer last.
  const pendingLayer = makeRouteLayer(0xee29b5, 0xfbbf24, 1)
  const visitedLayer = makeRouteLayer(0x16ba59, 0x34d982, 3)
  const layers = [pendingLayer, visitedLayer]

  const transform = new THREE.Object3D()
  const direction = new THREE.Vector3()
  const split = new THREE.Vector3()
  let markerBorders = null
  let disposed = false

  function reserve(mesh, geometry, material, count, renderOrder) {
    if (count <= 0 || mesh?.instanceMatrix.count >= count) return mesh
    mesh?.removeFromParent()
    mesh?.dispose()

    const capacity = Math.max(count, (mesh?.instanceMatrix.count ?? 0) * 2)
    const instances = new THREE.InstancedMesh(geometry, material, capacity)
    instances.frustumCulled = false
    instances.renderOrder = renderOrder
    instances.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    group.add(instances)
    return instances
  }

  function setInstance(mesh, index) {
    transform.updateMatrix()
    mesh.setMatrixAt(index, transform.matrix)
  }

  function addSegment(layer, from, to) {
    const length = direction.subVectors(to, from).length()
    if (length <= 1e-6) return

    transform.position.addVectors(from, to).multiplyScalar(0.5)
    transform.quaternion.setFromUnitVectors(cylinderAxis, direction.multiplyScalar(1 / length))
    transform.scale.set(lineRadius, length, lineRadius)
    setInstance(layer.segments, layer.segmentCount)
    layer.segmentCount++
  }

  function setCount(mesh, count) {
    if (!mesh) return
    mesh.visible = count > 0
    mesh.count = count
    if (count) mesh.instanceMatrix.needsUpdate = true
  }

  function update(points, progress) {
    if (disposed) return

    const route = Array.isArray(points) ? points.map(pointPosition) : []
    const completed = Number.isFinite(progress?.completedPoints)
      ? THREE.MathUtils.clamp(Math.trunc(progress.completedPoints), 0, route.length)
      : 0
    const activeFraction = clampFraction(progress?.segmentFraction)
    const visitedPoints = Array.isArray(progress?.visitedPoints) ? progress.visitedPoints : null
    const segmentFractions = Array.isArray(progress?.segmentFractions) ? progress.segmentFractions : null
    const sites = collectSites(route, visitedPoints, completed)

    for (const layer of layers) {
      layer.segments = reserve(layer.segments, segmentGeometry, layer.segmentMaterial, route.length - 1, layer.renderOrder)
      layer.markers = reserve(layer.markers, markerGeometry, layer.markerMaterial, sites.size, layer.renderOrder + 5)
      layer.segmentCount = 0
      layer.markerCount = 0
    }
    markerBorders = reserve(markerBorders, markerGeometry, markerBorderMaterial, sites.size, 5)

    for (let i = 1; i < route.length; i++) {
      const from = route[i - 1]
      const to = route[i]
      if (!from || !to) continue

      let fraction = 0
      if (segmentFractions) fraction = clampFraction(segmentFractions[i])
      else if (i < completed) fraction = 1
      else if (i === completed) fraction = activeFraction

      if (fraction === 1) addSegment(visitedLayer, from, to)
      else if (fraction === 0) addSegment(pendingLayer, from, to)
      else {
        split.lerpVectors(from, to, fraction)
        addSegment(visitedLayer, from, split)
        addSegment(pendingLayer, split, to)
      }
    }

    transform.quaternion.identity()
    let borderCount = 0
    for (const site of sites.values()) {
      const layer = site.visited ? visitedLayer : pendingLayer
      transform.position.copy(site.position)
      transform.scale.setScalar(markerBorderRadius)
      setInstance(markerBorders, borderCount)
      borderCount++
      transform.scale.setScalar(markerRadius)
      setInstance(layer.markers, layer.markerCount)
      layer.markerCount++
    }

    setCount(markerBorders, borderCount)
    for (const layer of layers) {
      setCount(layer.segments, layer.segmentCount)
      setCount(layer.markers, layer.markerCount)
    }
    labels.update(sites)
  }

  function dispose() {
    if (disposed) return
    disposed = true
    labels.dispose()
    group.removeFromParent()
    group.clear()
    markerBorders?.dispose()
    markerBorderMaterial.dispose()
    for (const layer of layers) {
      layer.segments?.dispose()
      layer.markers?.dispose()
      layer.segmentMaterial.dispose()
      layer.markerMaterial.dispose()
    }
    segmentGeometry.dispose()
    markerGeometry.dispose()
  }

  return { group, update, updateLabels: labels.layout, dispose }
}
