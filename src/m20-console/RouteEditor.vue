<script setup lang="ts">
import { computed,inject } from 'vue'
import { consoleKey } from './store'
import { routeEditorKey } from './routeEditor'
import { estimateStairZ,pointDefaults,pointKind,routeIssues,setPointKind,taskDefaults,transitCandidates } from './routeModel'
import DockCalibration from './DockCalibration.vue'
import DockCoordinates from './DockCoordinates.vue'
import { request } from './api'
import type { Route } from './types'
const emit=defineEmits<{pick:[];saved:[string]}>()
const store=inject(consoleKey)!,editor=inject(routeEditorKey)!,state=editor.state
const point=computed(()=>state.draft?.points[state.selected])
const locked=computed(()=>!!store.configurationBlock()||state.binding)
const { catalog, hasMap } = editor
const props = defineProps<{ mapCatalogError?: string }>()
const savedMap=computed(()=>store.routeMaps.data?.find(binding=>binding.routeId===state.draft?.id)?.mapKey??'')
const issues=computed(()=>state.draft?routeIssues(state.draft):[])
function choose(id:string){const route=store.routes.data?.find(route=>route.id===id);if(!route)return;if(state.dirty&&!window.confirm('放弃当前未保存的路线草稿？'))return;editor.load(route)}
function create(){if(state.dirty&&!window.confirm('放弃未保存草稿并新建路线？'))return;editor.create()}
function ensurePoint(){if(!point.value)return;const p=point.value;Object.assign(p,{...pointDefaults(p.sequence),...p,pointTask:{...taskDefaults(),...p.pointTask}})}
function terrain(){if(!point.value)return;ensurePoint();point.value.gait=point.value.mode==='STAIR'?0x3003:0x3002;if(point.value.mode==='STAIR')point.value.navigationMode=0;editor.changed()}
function kind(value:string){if(!point.value)return;setPointKind(point.value,value);editor.changed()}
function angle(value:string){if(!point.value)return;point.value.yaw=value.trim()===''?1000:Number(value)*Math.PI/180;editor.changed()}
function task(value:string){if(!point.value)return;point.value.pointTask=['MULTI_PERSON_SPIN','PERSON_APPROACH'].includes(value)?{...taskDefaults(),action:value,light:'FRONT',flashMode:'COUNT',durationMs:value==='MULTI_PERSON_SPIN'?30000:3000,blinkCount:2,spinCircles:value==='MULTI_PERSON_SPIN'?3:1,standoffMeters:2,approachSpeed:1}:{...taskDefaults(),...point.value.pointTask,action:value};if(value!=='NONE')point.value.pointInfo=1;editor.changed()}
function estimate(){if(!point.value||!state.draft||state.selected<1)return;const z=estimateStairZ(state.draft.points[state.selected-1]!,point.value);if(z!==null){point.value.z=Number(z.toFixed(3));editor.changed()}}
function pick(){if(locked.value)return;state.adding=!state.adding;if(state.adding)emit('pick')}
async function saveMap(){if(await editor.bindMap()&&state.draft)emit('saved',state.draft.id)}
async function save(){const value=await editor.save();if(value)emit('saved',value.id)}
async function removeRoute(){if(!state.draft||locked.value||!window.confirm('删除已保存路线“'+state.draft.name+'”？'))return;await editor.deleteRoute()}
function convertTransit(){if(!state.draft||locked.value)return;const points=transitCandidates(state.draft);if(!points.length||!window.confirm('将 '+points.map(i=>'P'+(i+1)).join('、')+' 设为过渡点？只修改草稿，末点、已有任务及等待点保留。'))return;for(const i of points)setPointKind(state.draft.points[i]!,'TRANSIT');editor.changed()}
async function reread(){if(store.configuration.scope!=='routes'){state.error='请在顶部读取对应操作的服务器状态，不会用路线读取解除其他操作';return}try{const values=await request<Route[]>('/api/routes');if(!Array.isArray(values))throw new Error('路线读取无效');store.routes.accept(values);const saved=values.find(route=>route.id===state.draft?.id);if(!window.confirm('已重新读取服务器。确认核对服务器版本并放弃当前未保存草稿？原请求不视为成功。'))return;if(saved)editor.load(saved);store.confirmConfigurationRead(true,'routes')}catch(error){state.error=error instanceof Error?error.message:String(error)}}
</script>
<template>
  <section class="route-editor" aria-label="路线编辑器">
    <label class="field">已保存路线<select data-testid="editor-route-select" :value="state.isNew?'':state.draft?.id||''" :disabled="store.busy||state.binding" @change="choose(($event.target as HTMLSelectElement).value)"><option value="">选择路线</option><option v-for="route in store.routes.data" :key="route.id" :value="route.id">{{ route.name }} · {{ store.routeMaps.data?.find(binding=>binding.routeId===route.id)?.mapKey || '未设置所属地图' }}</option></select></label>
    <div class="button-row"><button data-testid="editor-new" :disabled="store.busy||state.binding" @click="create">新建路线</button><button :disabled="!state.draft||store.busy||state.binding" @click="editor.copyAsNew">复制为新草稿</button></div>
    <p v-if="store.configurationBlock()" class="warning">{{ store.configurationBlock() }}</p>
    <p v-if="state.error||store.configuration.error" class="error-text" role="alert">{{ state.error||store.configuration.error }}</p><p v-if="state.message" role="status">{{ state.message }}</p>
    <button v-if="store.configuration.uncertain" @click="reread" :disabled="store.busy">读取服务器版本并核对</button>
    <template v-if="state.draft">
      <label class="field">巡检地图<select v-model="state.mapKey" data-testid="editor-map" :disabled="locked||!catalog" @change="state.adding=false">
        <option value="">选择巡检地图</option><option v-if="state.mapKey&&!hasMap" :value="state.mapKey" disabled>{{ state.mapKey }}（当前不可用）</option>
        <option v-for="key in catalog?.maps" :key="key" :value="key">{{ key }}{{ key===catalog?.activeId?'（当前地图）':'' }}</option>
      </select></label>
      <p v-if="!catalog||!catalog.maps.length" class="muted">{{ props.mapCatalogError || (catalog ? '106 上暂无可用地图' : '正在读取 106 的地图目录…') }}</p>
      <div class="button-row">
        <button v-if="!state.isNew" type="button" :disabled="locked||!hasMap||state.mapKey===savedMap" @click="saveMap">保存所属地图</button>
      </div>
      <fieldset :disabled="locked" class="editor-fieldset" @input="editor.changed">
        <label class="field">路线名称<input v-model="state.draft.name" data-testid="editor-name" maxlength="120"></label>
        <label class="field">识别策略<select v-model="state.draft.recognitionMode"><option value="OFF">关闭</option><option value="FACTORY">日间检测</option><option value="FACTORY_EDGE">边缘检测</option><option value="NIGHT">夜间微光</option><option value="FACTORY_HYBRID">日夜混合</option></select></label>
        <div class="button-row"><button type="button" data-testid="editor-add-map" :aria-pressed="state.adding" :disabled="!hasMap" @click="pick">{{ state.adding?'结束地图加点':'在地图点击加点' }}</button><button type="button" data-testid="editor-add" :disabled="!hasMap" @click="editor.addPoint({x:point?.x??0,y:point?.y??0})">添加数值点</button></div>
        <p class="hint">地图加点只编辑草稿，不发送运动指令。新点沿用前一点运动参数，但不复制到点动作。</p>
        <button type="button" :disabled="!transitCandidates(state.draft).length" @click="convertTransit">无动作中间点 → 过渡点</button><p class="hint">保留末点和实际任务。过渡点不等于连续路径，不通过放宽到达阈值跳点。</p>
        <ol class="editor-point-list"><li v-for="(p,index) in state.draft.points" :key="index"><button type="button" :aria-pressed="state.selected===index" @click="state.selected=index;ensurePoint()">P{{ index+1 }} · {{ pointKind(p)==='CHARGE'?'充电任务':p.pointInfo===0?'过渡点':p.pointInfo===3?'旧充电终点':'任务点' }} · {{ p.mode==='STAIR'?'楼梯':'平地' }}</button></li></ol>
        <template v-if="point">
          <div class="button-row"><button type="button" :disabled="state.selected===0" @click="editor.move(-1)">上移</button><button type="button" :disabled="state.selected===state.draft.points.length-1" @click="editor.move(1)">下移</button><button type="button" class="danger" @click="editor.remove">删除本点</button></div>
          <label class="field">点类型<select :value="pointKind(point)" data-testid="editor-kind" @change="kind(($event.target as HTMLSelectElement).value)"><option value="TASK">任务点</option><option value="TRANSIT">过渡点（自动经过）</option><option value="CHARGE" :disabled="state.selected!==state.draft.points.length-1">充电任务（仅末点）</option><option v-if="point.pointInfo===3" value="LEGACY_DOCK">旧物理充电终点（原样保留）</option></select></label>
          <p v-if="pointKind(point)==='CHARGE'" class="hint">生成模式下，执行时直接以生成的接近点替换本末点，不先访问原坐标；地图显示实际执行位置，路线原始坐标保留。保存距离后，在启动巡检时统一确认。</p>
          <DockCalibration v-if="pointKind(point)==='CHARGE'&&Number.isInteger(point.mapId)&&point.mapId>=0" :map-id="point.mapId"/>
          <DockCoordinates v-if="pointKind(point)==='CHARGE'&&Number.isInteger(point.mapId)&&point.mapId>=0" :map-id="point.mapId"/>
          <div class="editor-fields"><label v-for="(label,key) in {x:'X / 米',y:'Y / 米',z:'Z / 米',mapId:'地图编号'}" :key="key" class="field">{{ label }}<input v-model.number="point[key]" type="number" step="any" :data-testid="`editor-${key}`"></label></div>
          <label class="field">朝向 / °（留空自动）<input type="number" min="-180" max="180" step="any" :value="point.yaw===1000?'':point.yaw*180/Math.PI" @change="angle(($event.target as HTMLInputElement).value)"></label>
          <div class="editor-fields"><label class="field">地形<select v-model="point.mode" data-testid="editor-terrain" @change="terrain"><option value="FLAT">平地</option><option value="STAIR">楼梯</option></select></label><label class="field">导航方式<select v-model.number="point.navigationMode"><option :value="1">自主导航</option><option :value="0">直线导航</option></select></label><label class="field">步态<select v-model.number="point.gait"><option :value="0x3002">敏捷平地</option><option :value="0x3003">敏捷楼梯</option></select></label><label class="field">速度档位<select v-model.number="point.speed" data-testid="editor-speed"><option :value="0">正常（0）</option><option :value="1">低速（1）</option><option :value="2">高速（2）</option></select></label><label class="field">行进姿态<select v-model.number="point.manner"><option :value="0">前进行走</option><option :value="1">倒退行走</option></select></label><label class="field">停避障<select v-model.number="point.obstacleMode"><option :value="0">开启</option><option :value="1">关闭</option></select></label></div>
          <p v-if="point.navigationMode===0" class="warning hint">直线导航不等于自主绕障；启动时需明确选择按点位参数执行。</p>
          <template v-if="point.mode==='STAIR'"><div class="editor-fields"><label class="field">坡度角 / °<input v-model.number="point.stairAngleDeg" type="number" min="0.1" max="89.9" step=".1"></label><label class="field">台阶高 / 米<input v-model.number="point.stairRiseM" type="number" min=".001" step=".01"></label><label class="field">方向<select v-model="point.stairDirection"><option value="UP">上楼</option><option value="DOWN">下楼</option></select></label></div><button type="button" :disabled="state.selected===0" @click="estimate">按前一点与坡度估算本点 Z</button><p class="hint">仅显式楼梯点估算高度，保存不会重算已有 Z。台阶高度单独保留，不自动改成整级台阶。</p></template>
          <template v-if="point.pointInfo===1"><label class="field">到点执行任务（独立于导航点类型）<select :value="point.pointTask?.action||'NONE'" data-testid="editor-task" @change="task(($event.target as HTMLSelectElement).value)"><option value="NONE">无任务 / 经过</option><option value="BLINK_LIGHT">闪灯任务</option><option value="MULTI_PERSON_SPIN" :disabled="point.mode==='STAIR'">多人检测（原地旋转30秒）</option><option value="PERSON_APPROACH" :disabled="point.mode==='STAIR'">转圈找人并靠近</option><option value="SCAN_SEEK" :disabled="point.mode==='STAIR'">人员搜查任务</option><option value="CHARGE" :disabled="state.selected!==state.draft.points.length-1">充电任务（仅末点）</option></select></label><p v-if="point.pointTask?.action==='MULTI_PERSON_SPIN'" class="hint">到点先等待前摄检测流切换完成，不判断人数，再慢速旋转30秒（约2圈）后继续下一点。</p><p v-if="point.pointTask?.action==='PERSON_APPROACH'" class="hint">到点切换前摄，旋转一圈寻找首个确认的人物；居中后低速接近，人物框宽约占画面一半时停车，前灯闪两次，返回当前点再继续。人物接近画面上下边缘时提前停车；未找到人员则继续下一点。此任务按画面比例判断，不代表实测距离。</p><p v-if="point.pointTask?.action==='SCAN_SEEK'" class="hint">人员确认丢失后停止接近、返回本次任务原点；返程失败暂停，不自动跳点。</p></template>
          <details v-if="point.pointTask&&point.pointInfo===1&&pointKind(point)!=='CHARGE'&&!['MULTI_PERSON_SPIN','PERSON_APPROACH'].includes(point.pointTask.action)"><summary>到点任务参数</summary><div class="editor-fields"><label class="field">等待 / 毫秒<input v-model.number="point.pointTask.waitMs" type="number" min="0" max="300000"></label><label class="field">闪灯时长 / 毫秒<input v-model.number="point.pointTask.durationMs" type="number" min="200" max="60000"></label><label class="field">闪灯次数<input v-model.number="point.pointTask.blinkCount" type="number" min="1" max="60"></label><label class="field">间隔 / 毫秒<input v-model.number="point.pointTask.intervalMs" type="number" min="100" max="5000"></label><label class="field">照明<select v-model="point.pointTask.light"><option value="BOTH">前后</option><option value="FRONT">前灯</option><option value="REAR">后灯</option></select></label><label class="field">闪灯方式<select v-model="point.pointTask.flashMode"><option value="DURATION">按时长</option><option value="COUNT">按次数</option></select></label></div><label><input v-model="point.pointTask.manualApproval" type="checkbox">到点等待人工确认</label><template v-if="point.pointTask.action==='SCAN_SEEK'"><label class="field">搜查圈数<input v-model.number="point.pointTask.spinCircles" type="number" min="1" max="5"></label><label class="field">目标<select v-model="point.pointTask.targetMode"><option value="BOTH">所有人员</option><option value="HELMET">戴帽</option><option value="NO_HELMET">未戴帽</option></select></label><label class="field">停靠距离参考 / 米<input v-model.number="point.pointTask.standoffMeters" type="number" min="1.5" max="4" step=".1"></label><p class="hint">既有任务策略保留；人物接近仍受低速和已验证的停车链路限制。</p></template></details>
        </template>
        <label v-if="point?.pointTask?.action==='SCAN_SEEK'" class="field">人员接近速度
          <select v-model="point.pointTask.approachSpeed" @change="editor.changed">
            <option :value="null">继承任务安全低速</option><option :value="1">低速（1）</option>
            <option v-if="point.pointTask.approachSpeed!=null&&point.pointTask.approachSpeed!==1" :value="point.pointTask.approachSpeed">旧值 {{ point.pointTask.approachSpeed }}（请改为低速后执行）</option>
          </select>
        </label>
      </fieldset>
      <ul v-if="issues.length" class="error-text"><li v-for="issue in issues" :key="issue">{{ issue }}</li></ul>
      <div class="editor-save"><button class="primary" data-testid="editor-save" :disabled="locked||!hasMap||!!issues.length" @click="save">{{ state.isNew?'创建路线':'保存修改' }}{{ state.dirty?' · 未保存':'' }}</button><button class="danger" :disabled="locked||state.isNew" @click="removeRoute">删除路线</button></div>
    </template>
  </section>
</template>
