export const m20Sections = Object.freeze({
  overview: { title: '巡检总览', page: 'dashboard', view: 'overview' },
  workbench: { title: '实时工作台', page: 'console', view: 'workbench' },
  tasks: { title: '巡检任务', page: 'console', view: 'tasks' },
  maps: { title: '地图场景', page: 'console', view: 'maps' },
  records: { title: '巡检记录', page: 'dashboard', view: 'records' },
  alerts: { title: '告警中心', page: 'dashboard', view: 'alerts' },
  robots: { title: '机器狗管理', page: 'sensors', view: 'sensors' },
  settings: { title: '系统配置', page: 'console', view: 'detections' },
  video: { title: '机载相机', page: 'console', view: 'video' },
  rfid: { title: 'RFID 读卡', page: 'console', view: 'rfid' },
  personnel: { title: '人员档案', page: 'personnel', view: 'personnel' },
})

export const workbenchTools = Object.freeze({
  tasks: 'tasks',
  maps: 'maps',
  rfid: 'rfid',
  detections: 'detections',
  sensors: 'sensors',
  routes: 'routes',
  schedule: 'schedule',
})
