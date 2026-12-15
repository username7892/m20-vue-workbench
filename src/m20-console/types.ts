export interface Health { status: string; mode: string; controlEnabled: boolean; time: string; epochMillis?: number }
export interface DockPreview {x:number;y:number;z:number;yaw:number;mapId:number;mapKey:string;distance:number;revision:number;chargingX:number;chargingY:number}
export interface Robot { reachable: boolean; stale: boolean; observedAt: string; batteryPercent: number; x: number; y: number; z?:number; yaw: number; navigationReady: boolean; localizationReady: boolean; hardwareEmergencyStop: number; chargeState: number; errorCode?: string }
export interface PointTask {action:string;light?:string;flashMode?:string;durationMs?:number;blinkCount?:number;intervalMs?:number;waitMs?:number;manualApproval?:boolean;spinCircles?:number;standoffMeters?:number;arrivalAction?:string;targetMode?:string;approachSpeed?:number|null;[key:string]:unknown}
export interface Point { sequence: number; x: number; y: number; z?:number; yaw: number; mapId: number; pointInfo?:number;gait?:number;speed?:number;manner?:number;obstacleMode?:number;navigationMode?:number;mode?:string;stairAngleDeg?:number;stairDirection?:string;stairRiseM?:number;pointTask?:PointTask;[key:string]:unknown }
export interface Route { id: string; name: string; version: number; points: Point[]; returnToDock: { x: number; y: number; z?:number; yaw: number; mapId: number } | null;recognitionMode?:string;personInterruption?:Record<string,unknown>;[key:string]:unknown }
export interface RouteMapBinding { routeId: string; mapKey: string; routeVersion: number; mapRevision?: string }
export interface MapSession {mapping:boolean}
export interface PatrolSchedule {routeId:string|null;routeVersion:number|null;intervalSeconds:number;enabled:boolean;state:string;nextRunAt:string|null;lastTaskId:string|null;reason:string|null}
export interface Task { id: string; status: string; route: Route; completedPoints: number; totalPoints: number; currentPointIndex: number; events: string[]; failureCode?: string; holdReason?: string; holdGuidance?: string; startPhase?: string; pointTaskPhase?: string; returningToDock?: boolean; scanProgress?:{diagnostic?:string}; navigation?: { phase: string; status: string; updatedAt: string;value?:number;rawErrorCode?:string|null } }
export interface MapMetadata { width: number; height: number; resolution: number; originX: number; originY: number; originYaw: number; stale?: boolean; observedAt?: string }
export interface MapOption { id: string; selected: boolean; active: boolean }
export interface Video { enabled: boolean; cameras: { id: string; name: string; playerUrl: string }[] }
export interface DetectionItem {
  id: string; camera: string; label: string; confidence: number; count: number
  worldX: number; worldY: number; distance: number; bearing: number; robotX: number; robotY: number; robotYaw: number; imageX: number; imageY: number
  snapshotId?: string | null; observedAt: string; receivedAt: string; safetyStatus: string
  sector?: unknown; box?: unknown
}
export interface DetectionStreams {
  streamUrls: Record<string,string>; webrtcUrls: Record<string,string>; webrtcRawUrls: Record<string,string>
  enabled?: boolean; localizationReady?: boolean; updatedAt?: string | null; ttlSeconds?: number; items?: DetectionItem[]
  yoloEnabled?: boolean; cameraArmed?: Record<string,boolean>; detectorReady?: Record<string,boolean>; stoppedCameras?: string[]
}
export interface HelmetAlert { key: string; item: DetectionItem; acknowledged: boolean }
export interface Person { epc: string; name: string; employeeNo: string; department: string; active: boolean }
export interface Rfid { online: boolean; status: string; observedAt?: string | null; receivedAt?: string | null; message?: string; deviceId?: string; epc?: string; matchStatus?: string; person?: Person; tags: Rfid[]; tid?: string | null; rssi?: number | null; readCount?: number; scanId?: string | null; snapshotId?: string | null; snapshotAt?: string | null }
export type TaskMode = 'PATROL' | 'CHARGE'
export type TaskAction = 'pause' | 'resume' | 'cancel'
