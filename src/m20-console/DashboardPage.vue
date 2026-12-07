<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { dashboardTime,daysBefore,rangeError,readDashboard,reportHref,shanghaiToday,statusText,type DashboardSummary } from './dashboard'
import { legacyHref } from './legacy'

const props = withDefaults(defineProps<{ view?: string }>(), { view: 'overview' })
const headings = { overview: '巡检数据看板', records: '巡检记录', alerts: '检测与 RFID 告警' } as const
const heading = computed(() => headings[props.view as keyof typeof headings] || headings.overview)
const from=ref(shanghaiToday()),to=ref(shanghaiToday())
const data=ref<DashboardSummary|null>(null),error=ref(''),loading=ref(false)
let generation=0,controller:AbortController|null=null
const maxTasks=computed(()=>Math.max(1,...(data.value?.daily.map(day=>day.tasks)||[])))
const maxCategory=computed(()=>Math.max(1,...(data.value?.categories.map(c=>c.count)||[])))
const metrics=computed(()=>{
  const t=data.value!.totals
  const result = [
    {id:'tasks',label:'巡检任务',value:t.tasks,unit:'次',hint:`成功 ${t.succeeded} · 失败 ${t.failed} · 进行/暂停 ${t.active} · 取消 ${t.cancelled}${t.other?` · 其他 ${t.other}`:''}`},
    {id:'people',label:'人员轨迹记录',value:t.peopleTracks,unit:'条',hint:'不等于跨巡检去重人数'},
    {id:'helmet',label:'未戴头盔轨迹',value:t.noHelmet,unit:'条',hint:'每条轨迹出现过未戴头盔计一次'},
    {id:'rfid',label:'RFID 异常记录',value:t.rfidAbnormal,unit:'条',hint:`未登记 / 未读到 / 设备错误；身份未知 ${t.rfidUnknown??'暂无'} 条`},
    {id:'objects',label:'物品检测记录',value:t.objectRecords,unit:'条',hint:'非人员分类记录，不等于独立物品数'},
  ]
  return props.view === 'alerts' ? result.filter(metric => metric.id === 'helmet' || metric.id === 'rfid' || metric.id === 'objects') : result
})
async function load(page=0) {
  const invalid=rangeError(from.value,to.value)
  if(invalid){error.value=invalid;return}
  const current=++generation
  controller?.abort();controller=new AbortController()
  const requestFrom=from.value,requestTo=to.value
  if(data.value&&(data.value.from!==requestFrom||data.value.to!==requestTo)){data.value=null;page=0}
  loading.value=true;error.value=''
  const abort=controller
  const timeout=setTimeout(()=>abort.abort(),15000)
  try{const result=await readDashboard(requestFrom,requestTo,page,abort.signal);if(current===generation)data.value=result}
  catch(e){if(current===generation)error.value=abort.signal.aborted?'读取超时，请稍后刷新':e instanceof Error?e.message:'统计读取失败'}
  finally{clearTimeout(timeout);if(current===generation)loading.value=false}
}
function quick(days:number){to.value=shanghaiToday();from.value=daysBefore(to.value,days-1);void load()}
onMounted(()=>void load());onUnmounted(()=>{generation++;controller?.abort()})
</script>

<template>
  <!-- Existing visual system: 14px body / 12px helper / 24px page title,
       ui-bg + ui-surface, 16px grid rhythm, 44px controls, semantic status colors. -->
  <div class="dashboard-page">
    <header class="dashboard-heading">
      <div><h1>{{ heading }}</h1><p>{{ view === 'records' ? '按日期查看任务结果和巡检报告。' : view === 'alerts' ? '按日期查看安全帽、RFID 与物品检测记录。' : '查看巡检任务和检测统计。' }}</p></div>
      <div class="dashboard-actions"><a v-if="view !== 'records'" :href="legacyHref('/evidence-files.html')" target="_blank" rel="noopener">检测 / RFID 档案 ↗</a><button data-testid="dashboard-refresh" :disabled="loading" @click="load(data?.tasks.page||0)">{{loading?'读取中…':'刷新数据'}}</button></div>
    </header>

    <form class="dashboard-filters" @submit.prevent="load()">
      <div class="dashboard-actions"><button type="button" @click="quick(1)">今天</button><button type="button" data-testid="range-week" @click="quick(7)">近7天</button></div>
      <label>开始日期<input name="dashboard-from" v-model="from" type="date" required></label>
      <label>结束日期<input name="dashboard-to" v-model="to" type="date" required></label>
      <button type="submit">查询</button><span class="dashboard-muted">北京时间 · 最多366天</span>
    </form>
    <div v-if="error" class="dashboard-error" role="alert">{{error}}<span v-if="data"> · 以下为旧数据，尚未刷新成功</span></div>
    <p v-if="loading" role="status">正在读取统计记录…</p>

    <template v-if="data">
      <div class="dashboard-meta"><span data-testid="displayed-range">当前展示：{{data.from}} 至 {{data.to}}</span><span>生成于 {{dashboardTime(data.generatedAt)}}</span></div>
      <section v-if="view !== 'records'" class="dashboard-metrics" aria-label="统计概览">
        <article v-for="metric in metrics" :key="metric.id" :data-testid="`metric-${metric.id}`" class="dashboard-card">
          <h2>{{metric.label}}</h2><div class="dashboard-number">{{metric.value===null?'暂无数据':metric.value.toLocaleString()}}<small v-if="metric.value!==null">{{metric.unit}}</small></div><p>{{metric.hint}}</p>
        </article>
      </section>

      <div v-if="view !== 'records'" class="dashboard-charts">
        <section v-if="view === 'overview'" class="dashboard-section"><h2>每日巡检趋势</h2><p class="dashboard-muted">按任务创建日期统计，状态取当前查询结果</p>
          <div class="dashboard-trend" role="img" aria-label="每日巡检任务数量；具体值见下表"><div v-for="day in data.daily" :key="day.date" class="dashboard-trend-day" :title="`${day.date}：${day.tasks}次`"><span>{{day.tasks}}</span><div :style="{height:`${day.tasks/maxTasks*100}px`}"></div><small>{{day.date.slice(5)}}</small></div></div>
          <details><summary>展开每日明细</summary><div class="dashboard-table"><table><thead><tr><th>日期</th><th>任务</th><th>成功</th><th>失败</th><th>人员轨迹</th><th>未戴头盔</th><th>RFID异常</th><th>物品记录</th></tr></thead><tbody><tr v-for="day in data.daily" :key="day.date"><td>{{day.date}}</td><td>{{day.tasks}}</td><td>{{day.succeeded}}</td><td>{{day.failed}}</td><td>{{day.peopleTracks??'暂无'}}</td><td>{{day.noHelmet??'暂无'}}</td><td>{{day.rfidAbnormal??'暂无'}}</td><td>{{day.objects??'暂无'}}</td></tr></tbody></table></div></details>
        </section>
        <section class="dashboard-section"><h2>物品分类记录</h2><p class="dashboard-muted">仅显示已落库的非人员类别；记录条数可能包含同一物体重复观测</p>
          <p v-if="!data.categories.length">暂无物品分类数据</p>
          <div class="dashboard-categories"><div v-for="category in data.categories" :key="category.label" class="dashboard-category"><div><span>{{category.label}}</span><strong>{{category.count.toLocaleString()}} 条</strong></div><meter :value="category.count" :max="maxCategory">{{category.count}}</meter></div></div>
          <p class="dashboard-muted">垃圾、烟头等类别只有在检测程序实际上报并保存后才会出现；暂无记录不代表未发现异常。</p>
        </section>
      </div>

      <section v-if="view !== 'alerts'" class="dashboard-section"><div class="dashboard-section-heading"><h2>巡检任务记录</h2><span class="dashboard-muted">共 {{data.tasks.total}} 次 · 每页 {{data.tasks.size}} 条</span></div>
        <p v-if="!data.tasks.items.length">暂无巡检任务</p>
        <div v-else class="dashboard-table"><table><thead><tr><th>创建时间</th><th>路线 / 任务</th><th>状态</th><th>结束时间</th><th>结果码</th><th>明细</th></tr></thead><tbody><tr v-for="task in data.tasks.items" :key="task.id"><td>{{dashboardTime(task.createdAt)}}</td><td>{{task.routeName||'未命名路线'}}<small class="dashboard-task-id">{{task.id}}</small></td><td><span class="dashboard-status" :data-status="task.status">{{statusText(task.status)}}</span></td><td>{{task.finishedAt?dashboardTime(task.finishedAt):'—'}}</td><td>{{task.failureCode||'—'}}</td><td><a data-testid="task-report" :href="reportHref(task.id)" target="_blank" rel="noopener">查看报告 ↗</a></td></tr></tbody></table></div>
        <div class="dashboard-pagination"><button :disabled="loading||data.tasks.page===0" @click="load(data!.tasks.page-1)">上一页</button><span>第 {{data.tasks.page+1}} / {{Math.max(1,Math.ceil(data.tasks.total/data.tasks.size))}} 页</span><button data-testid="tasks-next" :disabled="loading||(data.tasks.page+1)*data.tasks.size>=data.tasks.total" @click="load(data!.tasks.page+1)">下一页</button></div>
      </section>
      <section class="dashboard-section dashboard-scope"><h2>数据口径</h2><p>仅统计当前平台数据库留存的数据，已清理或仅存在文件归档中的记录不计入。检测记录尚无可靠的任务关联，不把同日检测强行归给某次巡检。</p><p>人员按轨迹记录计数，不等于跨巡检去重人数；物品按记录条数计数。RFID 标签登记不代表已确认画面人物身份。检测指标显示「暂无」表示无可用证据；0表示已有对应判定记录、其中未记录该异常，不代表安全通过。</p><p v-if="data.skippedRecords" class="dashboard-warning">有 {{data.skippedRecords}} 条记录损坏或字段不足，未计入检测统计，请核对原始档案。</p></section>
    </template>
    <p v-else-if="!loading&&!error">暂无统计结果，请选择日期查询。</p>
  </div>
</template>

<style scoped>
.dashboard-page{height:100%;overflow:auto;padding:24px;max-width:1800px;margin:auto;color:var(--ui-text);font-size:14px;line-height:1.6}.dashboard-heading,.dashboard-actions,.dashboard-meta,.dashboard-section-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.dashboard-heading h1{margin:2px 0;font-size:24px}.dashboard-heading p,.dashboard-muted,.dashboard-meta,.dashboard-card p{color:var(--ui-muted)}.dashboard-heading p{margin:0}.dashboard-eyebrow{color:var(--ui-accent);font-size:11px;letter-spacing:.16em}.dashboard-page a{color:var(--ui-accent);text-decoration:underline;text-underline-offset:4px}.dashboard-page button,.dashboard-page input,.dashboard-actions a{min-height:44px;box-sizing:border-box}.dashboard-page button,.dashboard-page input{font:inherit;border:1px solid var(--ui-line);border-radius:var(--ui-radius);background:var(--ui-inset);color:var(--ui-text);padding:8px 12px}.dashboard-page button{cursor:pointer}.dashboard-page button:disabled{opacity:.5;cursor:default}.dashboard-page :is(button,input,a,summary):focus-visible{outline:2px solid var(--ui-accent);outline-offset:3px}.dashboard-actions{justify-content:flex-start}.dashboard-actions a{display:flex;align-items:center}.dashboard-filters{display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap;background:var(--ui-surface);border:1px solid var(--ui-line);padding:16px;margin:20px 0 12px;border-radius:var(--ui-radius)}.dashboard-filters label{display:grid;gap:4px;font-size:12px}.dashboard-meta{font-size:12px;margin:12px 0}.dashboard-metrics{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:16px}.dashboard-card,.dashboard-section{background:var(--ui-surface);border:1px solid var(--ui-line);border-radius:var(--ui-radius);padding:18px;min-width:0}.dashboard-page h2{font-size:15px;font-weight:600;margin:0 0 8px}.dashboard-number{font-size:32px;font-weight:650;font-variant-numeric:tabular-nums;line-height:1.5}.dashboard-number small{font-size:12px;color:var(--ui-muted);margin-left:8px}.dashboard-card p{font-size:12px;margin:6px 0 0}.dashboard-charts{display:grid;grid-template-columns:1.2fr 1fr;gap:16px;margin:16px 0}.dashboard-section{margin-bottom:16px}.dashboard-charts .dashboard-section{margin-bottom:0}.dashboard-trend{display:flex;align-items:flex-end;gap:10px;overflow-x:auto;height:170px;margin:14px 0}.dashboard-trend-day{display:flex;flex-direction:column;justify-content:flex-end;align-items:center;flex:1 0 36px;font-size:12px}.dashboard-trend-day>div{background:var(--ui-accent);width:min(100%,44px);min-height:1px}.dashboard-trend-day small{margin-top:8px;white-space:nowrap}.dashboard-table{overflow:auto;margin:12px 0}.dashboard-table table{width:100%;border-collapse:collapse;text-align:left;white-space:nowrap}.dashboard-table th,.dashboard-table td{padding:12px;border-bottom:1px solid var(--ui-line)}.dashboard-table th{color:var(--ui-muted);font-size:12px}.dashboard-task-id{display:block;max-width:260px;overflow:hidden;text-overflow:ellipsis;color:var(--ui-muted);font-size:11px}.dashboard-status{padding:4px 8px;background:var(--ui-raised);border-radius:3px}.dashboard-status[data-status="FAILED"]{background:var(--ui-danger-bg);color:var(--ui-danger)}.dashboard-status[data-status="SUCCEEDED"]{background:var(--ui-info-bg);color:var(--ui-info)}.dashboard-categories{max-height:260px;overflow:auto}.dashboard-category{margin:12px 0}.dashboard-category>div{display:flex;justify-content:space-between;gap:12px;overflow-wrap:anywhere}.dashboard-category meter{width:100%;height:10px;accent-color:var(--ui-accent)}.dashboard-pagination{display:flex;justify-content:flex-end;align-items:center;gap:12px;flex-wrap:wrap}.dashboard-error{padding:12px;background:var(--ui-danger-bg);color:var(--ui-danger)}.dashboard-warning{color:var(--ui-warning)}.dashboard-scope{font-size:12px;color:var(--ui-muted)}.dashboard-page summary{cursor:pointer;min-height:44px;display:list-item;align-content:center}
@media(max-width:1150px){.dashboard-metrics{grid-template-columns:repeat(3,minmax(0,1fr))}.dashboard-charts{grid-template-columns:1fr}}@media(max-width:650px){.dashboard-page{padding:12px}.dashboard-metrics{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.dashboard-card{padding:12px}.dashboard-number{font-size:25px}.dashboard-heading h1{font-size:21px}.dashboard-filters{gap:8px}.dashboard-filters label{flex:1;min-width:130px}.dashboard-section{padding:12px}}
</style>
