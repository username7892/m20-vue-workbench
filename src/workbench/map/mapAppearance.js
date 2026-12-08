const dark = {
  plan: {
    glow: '#1b2d43',
    backdrop: '#0a1320',
    slab: '#17243a',
    floorStart: '#2d4057',
    floorEnd: '#25364a',
    boundary: '#87a4c069',
    gridMajor: '#7999ba4d',
    gridMinor: '#7999ba27',
    obstacleEdge: '#b3c8da',
    obstacleBase: 105,
    archivedFree: '#41556a',
    archivedOccupied: '#d1ddeb',
    archivedUnknown: '#17273b',
    speckle: '#819eb765',
    projection: '#84badb',
    scale: '#bed2e6',
    route: '#f3af68',
    routeLight: '#ffcf99',
    routeVisited: '#4bdba3',
    nodeFill: '#203149',
    robotFill: '#26384e',
    draft: '#74dbef',
    scanLine: '#52cbe83b',
    scanHit: '#79d6eed2',
  },
  cloud: {
    background: '#0b1523',
    gridMajor: '#6885a3',
    gridMinor: '#4a6683',
    plan: '#aac9e0',
    low: '#366b99',
    middle: '#78b7d7',
    high: '#d4eaf9',
    route: '#f4ad66',
    routeVisited: '#4bdba3',
    robot: '#ffbd7d',
    markerFill: '#213147',
    draft: '#74dbef',
    scanLine: '#61badb',
    scanHit: '#79d6ee',
    liveScan: '#48f2e3',
  },
}

const light = {
  plan: {
    glow: '#f9fbfe',
    backdrop: '#eaf0f6',
    slab: '#e2eaf3',
    floorStart: '#e4edf7',
    floorEnd: '#d9e6f2',
    boundary: '#667e9b8c',
    gridMajor: '#536f9052',
    gridMinor: '#536f9032',
    obstacleEdge: '#527295',
    obstacleBase: 57,
    archivedFree: '#f6f9fd',
    archivedOccupied: '#354b63',
    archivedUnknown: '#d4e0ed',
    speckle: '#59779866',
    projection: '#2a5779',
    scale: '#3b5775',
    route: '#99490c',
    routeLight: '#7b3605',
    routeVisited: '#08744f',
    nodeFill: '#fff6e7',
    robotFill: '#fff7e9',
    draft: '#216783',
    scanLine: '#2167833b',
    scanHit: '#216783d9',
  },
  cloud: {
    background: '#edf2f7',
    gridMajor: '#607895',
    gridMinor: '#879eb6',
    plan: '#41688a',
    low: '#668fac',
    middle: '#406e91',
    high: '#20476c',
    route: '#aa5314',
    routeVisited: '#08744f',
    robot: '#aa4d0c',
    markerFill: '#fff4de',
    draft: '#216783',
    scanLine: '#367d9d',
    scanHit: '#216783',
    liveScan: '#007d86',
  },
}

export function mapAppearance(value) {
  return value === 'light' ? light : dark
}

function occupancyScenePalette({ plan, cloud }, occupancy) {
  return {
    ...plan,
    ...occupancy,
    backdrop: cloud.background,
    slab: cloud.background,
    boundary: `${cloud.plan}52`,
    gridMajor: `${cloud.gridMajor}7a`,
    gridMinor: `${cloud.gridMinor}57`,
    obstacleEdge: cloud.plan,
    archivedOccupied: cloud.high,
    projection: cloud.middle,
    scale: cloud.plan,
    route: cloud.route,
    routeLight: cloud.route,
    robot: cloud.robot,
    robotFill: cloud.markerFill,
    nodeFill: cloud.markerFill,
    draft: cloud.draft,
    scanLine: `${cloud.scanLine}2b`,
    scanHit: cloud.scanHit,
  }
}

const darkOccupancyScene = occupancyScenePalette(dark, {
  floorStart: '#2a4055', floorEnd: '#203346', archivedFree: '#34495e', archivedUnknown: '#142131',
})
const lightOccupancyScene = occupancyScenePalette(light, {
  floorStart: '#e9eff5', floorEnd: '#dbe5ef', archivedFree: '#fafcfe', archivedUnknown: '#dbe5f0',
})

export function occupancyAppearance(value) {
  return value === 'light' ? lightOccupancyScene : darkOccupancyScene
}

const poseDemoStops = {
  dark: ['#3972d8', '#41d8c0', '#f4cd78'],
  light: ['#2346a3', '#087d78', '#975413'],
}

export function pointCloudColorStops(appearance, style) {
  if (style === 'pose-demo') return appearance === 'light' ? poseDemoStops.light : poseDemoStops.dark
  const { low, middle, high } = mapAppearance(appearance).cloud
  return [low, middle, high]
}
