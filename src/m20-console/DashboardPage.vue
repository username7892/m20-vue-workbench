<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { ArrowRight, ChevronDown, ExternalLink, RefreshCw } from 'lucide-vue-next'
import { taskSource, sourceBreakdown, canOpenReport, dashboardTime, recordTimeIssue, recordStatus, reportHref, statusText, taskSummary } from './dashboard'
import { useDashboardQuery, type AppliedRange } from './useDashboardQuery'
import { sectionUrl } from '../workbench/workbenchNavigation'
import { legacyAvailable } from './capabilities'
import { legacyHref } from './legacy'

const props = defineProps<{ view: string; from: string | null; to: string | null; metric: string; href: string; restorePage?: number }>()
const emit = defineEmits<{
  'range-applied': [range: AppliedRange]
  'access-lost': []
  navigate: [id: string, options: { from: string; to: string; metric?: string }]
}>()
const { from, to, data, pending, failed, completed, dirty, error, submit, quick, refresh, retry } =
  useDashboardQuery(props, range => emit('range-applied', range), () => emit('access-lost'))
const overview = computed(() => props.view === 'overview')
const page = ref<HTMLElement>()
const toolsOpen = ref(false)
const playback = legacyAvailable('/#playback')
const evidence = legacyAvailable('/evidence-files.html')
const tasks = computed(() => data.value?.tasks)
const demoCount = computed(() => tasks.value?.items.filter(task => taskSource(task) === '演示').length ?? 0)
const complete = computed(() => tasks.value?.page === 0 && tasks.value.items.length === tasks.value.total
  && tasks.value.total === data.value?.totals.tasks)
const alertDays = computed(() => data.value?.daily?.map(day => ({
  date: day.date, count: props.metric === 'helmet' ? day.noHelmet : day.rfidAbnormal,
})).filter(day => day.count !== null && day.count > 0))
const timeIssues = computed(() => {
  const generated = data.value?.generatedAt ?? null
  return new Map(tasks.value?.items.map(task => [task.id, recordTimeIssue(task, generated)] as const).filter(([, reason]) => reason))
})
const pageCount = computed(() => tasks.value ? Math.ceil(tasks.value.total / tasks.value.size) : 0)
const summary = computed(() => tasks.value ? taskSummary(tasks.value) : [])
const maxTasks = computed(() => Math.max(1, ...data.value?.daily?.map(day => day.tasks) ?? []))
const maxCategory = computed(() => data.value?.categories?.reduce((max, c) => Math.max(max, c.count), 1) ?? 1)
const showResult = computed(() => !overview.value || pending.value?.action !== '查询')

function count(value: number | null | undefined) {
  if (value === undefined) return '数据异常'
  return value === null ? '暂无数据' : value.toLocaleString('zh-CN')
}

function destination(id: string, metric?: string, range: {from:string;to:string} = data.value!) {
  const { from, to } = range
  const options = { from, to, metric }
  const href = sectionUrl(props.href, id, options).href
  function follow(event: MouseEvent) {
    if (event.defaultPrevented || event.button > 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    emit('navigate', id, options)
  }
  return { href, onClick: follow }
}

const metrics = computed(() => {
  const { totals: t, taskCountConflict } = data.value!
  const breakdown = [
    ['成功', t.succeeded], ['失败', t.failed], ['进行/暂停', t.active], ['取消', t.cancelled], ['其他', t.other],
  ] as const
  const items = [
    {
      id: 'tasks', label: '巡检任务（全部来源）', value: t.tasks, unit: '次',
      message: taskCountConflict ? '任务数量待核对' : '',
      hint: taskCountConflict ? '统计与任务列表总数不一致' : breakdown
        .filter(([label, value]) => label !== '其他' || value !== 0)
        .map(([label, value]) => label + ' ' + count(value)).join(' · '),
    },
    { id: 'people', label: '人员轨迹记录', value: t.peopleTracks, unit: '条', hint: '不等于跨巡检去重人数' },
    { id: 'helmet', label: '未戴头盔轨迹', value: t.noHelmet, unit: '条', hint: '每条轨迹出现过未戴头盔计一次' },
    { id: 'rfid', label: 'RFID 异常记录', value: t.rfidAbnormal, unit: '条',
      hint: '未登记 / 未读到 / 设备错误 · 身份未知 ' + count(t.rfidUnknown)
        + (typeof t.rfidUnknown === 'number' ? ' 条' : '') + (overview.value ? '' : '（单独统计，不合计）') },
    { id: 'objects', label: '物品检测记录', value: t.objectRecords, unit: '条', hint: '非人员分类记录，不等于独立物品数' },
  ]
  return items.filter(item => overview.value || ['helmet', 'rfid'].includes(item.id))
    .map(item => ({
      ...item,
      link: overview.value && ['helmet', 'rfid'].includes(item.id) ? destination('alerts', item.id) : null,
      targeted: props.view === 'alerts' && props.metric === item.id,
    }))
})

function focusResult(selector: string, block: ScrollLogicalPosition = 'nearest') {
  const target = page.value?.querySelector<HTMLElement>(selector)
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block })
}

// The dashboard views reuse one scroll container. Only navigation, a paging
// action or an error moves focus. Polls and successful refreshes never do.
watch(() => props.view, () => {
  toolsOpen.value = false
  if (page.value) page.value.scrollTop = 0
})
watch(completed, target => {
  if (target?.view === 'records' && target.action === '翻页') focusResult('#record-heading', 'start')
}, { flush: 'post' })
watch(error, message => {
  if (message && !overview.value) focusResult('.dashboard-error')
}, { flush: 'post' })
onMounted(() => {
  if (error.value && !overview.value) focusResult('.dashboard-error')
})
watch([() => props.view, () => props.metric, () => Boolean(data.value)], ([view, metric, ready]) => {
  if (view !== 'alerts' || !metric || !ready) return
  focusResult('[data-targeted="true"]')
}, { flush: 'post' })
</script>

<template>
  <div ref="page" class="dashboard-page" :class="['is-' + view, { 'history-page': !overview }]" data-testid="dashboard-page">
    <form class="dashboard-filters" novalidate @submit.prevent="submit">
      <h3 v-if="view === 'alerts'">历史异常统计</h3>
      <div class="dashboard-actions">
        <button type="button" @click="quick(1)">今天</button>
        <button type="button" data-testid="range-week" @click="quick(7)">近7天</button>
      </div>
      <label>开始日期<input name="dashboard-from" v-model="from" type="date" required></label>
      <label>结束日期<input name="dashboard-to" v-model="to" type="date" required></label>
      <button type="submit" class="query-button primary">查询</button>
      <button v-if="overview || data" type="button" data-testid="dashboard-refresh" :disabled="!data" :aria-disabled="!!pending || !data" @click="refresh()">
        <RefreshCw :size="14" aria-hidden="true" />{{ overview ? '刷新数据' : view === 'records' ? '刷新记录' : '刷新统计' }}
      </button>
      <span class="dashboard-muted">北京时间 · 最多 366 天</span>
      <template v-if="view === 'records'">
        <button type="button" class="record-trigger" data-testid="record-tools" :aria-expanded="toolsOpen"
          aria-controls="record-tools" @click="toolsOpen = !toolsOpen">
          记录工具 <ChevronDown :size="16" aria-hidden="true" />
        </button>
        <div id="record-tools" v-show="toolsOpen" class="history-tools">
          <template v-if="playback || evidence">
            <a v-if="playback" :href="legacyHref('/#playback')" target="_blank" rel="noopener noreferrer">
              录像回放与导出 <ExternalLink :size="14" aria-hidden="true" />
            </a>
            <span v-else>录像回放与导出尚未验证</span>
            <a v-if="evidence" :href="legacyHref('/evidence-files.html')" target="_blank" rel="noopener noreferrer">
              证据文件归档 <ExternalLink :size="14" aria-hidden="true" />
            </a>
            <span v-else>证据文件归档尚未验证</span>
            <span>外部页面在新标签页打开，未按本次查询自动筛选。</span>
          </template>
          <span v-else>录像回放与导出、证据文件归档尚未验证，暂不可打开。</span>
        </div>
      </template>
    </form>
    <div v-if="view === 'alerts'" class="history-tools">
      <template v-if="evidence">
        <a :href="legacyHref('/evidence-files.html')" target="_blank" rel="noopener noreferrer">
          检测与 RFID 证据归档 <ExternalLink :size="14" aria-hidden="true" />
        </a>
        <span>外部通用归档在新标签页打开，请在归档页核对日期与来源。</span>
      </template>
      <span v-else>检测与 RFID 证据归档尚未验证，暂不可打开。</span>
    </div>
    <p v-if="dirty && !pending" class="dashboard-warning" role="status">日期已修改，请点击查询</p>
    <div v-if="error" class="dashboard-error" role="alert" tabindex="-1">
      <span v-if="failed">
        {{ failed.from }} 至 {{ failed.to }}<template v-if="view === 'records'"> 第 {{ failed.page + 1 }} 页</template>
        {{ failed.action }}失败 · {{ error }}
        <template v-if="data">。仍展示 {{ data.from }} 至 {{ data.to }}<template v-if="view === 'records' && tasks"> 第 {{ tasks.page + 1 }} 页</template>的上次结果{{ failed.outOfRange ? '（已过期）' : '' }}</template>
      </span>
      <span v-else>{{ error }}</span>
      <button v-if="failed" type="button" data-testid="dashboard-retry" @click="retry">
        {{ failed.outOfRange ? '回到第 1 页' : view === 'records' ? '重试第 ' + (failed.page + 1) + ' 页' : '重试' }}
      </button>
    </div>
    <p v-if="pending" role="status">正在读取统计记录… {{ pending.from }} 至 {{ pending.to }}
      <template v-if="view === 'records'"> · 第 {{ pending.page + 1 }} 页</template>
    </p>

    <template v-if="data && showResult">
      <div class="dashboard-meta">
        <span data-testid="displayed-range">当前展示：{{ data.from }} 至 {{ data.to }}</span>
        <span>{{ data.generatedAt ? '生成于 ' + dashboardTime(data.generatedAt) : '生成时间未知' }}</span>
      </div>
      <p v-if="view !== 'alerts' && tasks?.items.length" class="dashboard-muted" data-testid="source-count">
        {{ complete ? '所选日期' : '仅本页' }} · {{ sourceBreakdown(tasks.items) }}
        <span v-if="!complete"> · 分页数据无法推算全期来源</span>
      </p>
      <p v-if="demoCount" role="status" class="dashboard-warning" data-testid="demo-count">
        本页含 {{ demoCount }} 条演示任务，服务汇总包含演示数据，不能用于实机验收。
      </p>
      <p v-if="data.totals.active" class="dashboard-warning">所选日期中有 {{ data.totals.active }} 条记录为进行中或暂停。当前运行状态请以工作台实时任务为准。</p>
      <p v-if="timeIssues.size" role="status" class="warning" data-testid="record-time-warning">本页有 {{ timeIssues.size }} 条任务时间异常，已保留原时间，请核对服务和设备时钟。</p>
      <section v-if="view !== 'records'" class="dashboard-metrics" :aria-label="overview ? '统计概览' : '历史异常统计'">
        <component v-for="item in metrics" :key="item.id" :is="item.link ? 'a' : 'article'" v-bind="item.link || {}"
          :data-testid="'metric-' + item.id" class="dashboard-card"
          :tabindex="item.targeted ? -1 : undefined" :data-targeted="item.targeted || undefined">
          <h3>{{ item.label }}</h3>
          <div class="dashboard-number" :class="{ 'is-message': item.message || typeof item.value !== 'number' }">
            {{ item.message || count(item.value) }}<small v-if="!item.message && typeof item.value === 'number'"> {{ item.unit }}</small>
          </div>
          <p>{{ item.hint }}</p>
          <span v-if="item.link" class="metric-action">查看同期告警统计 <ArrowRight :size="15" aria-hidden="true" /></span>
          <a v-if="view === 'alerts' && !item.targeted && typeof item.value === 'number' && item.value > 0"
            class="metric-action" :data-testid="'inspect-' + item.id" v-bind="destination('alerts', item.id)">按天核对相关记录</a>
          <span v-if="item.targeted" class="metric-action">当前查看 · {{ item.label }}</span>
        </component>
      </section>

      <section v-if="view === 'alerts' && metric" class="dashboard-section" data-testid="alert-days">
        <h3>{{ metric === 'helmet' ? '未戴头盔轨迹' : 'RFID 异常记录' }} · 按天核对</h3>
        <p v-if="!alertDays" class="dashboard-warning">每日统计不可用，请刷新核对。</p>
        <template v-else-if="alertDays.length">
          <p class="dashboard-muted">当前接口仅提供汇总。下列链接按任务创建日期查询，不能据此判定告警所属任务或点位。</p>
          <div class="dashboard-table"><table>
            <thead><tr><th>日期</th><th>异常条数</th><th>核对入口</th></tr></thead>
            <tbody><tr v-for="day in alertDays" :key="day.date">
              <td>{{ day.date }}</td><td>{{ day.count }}</td>
              <td><a data-testid="alert-records" v-bind="destination('records', undefined, {from:day.date,to:day.date})">查看当天巡检记录</a></td>
            </tr></tbody>
          </table></div>
        </template>
        <p v-else>{{ metrics.find(item => item.targeted)?.value === 0 ? '所选日期没有这类异常。' : '没有可供核对的每日明细。' }}</p>
      </section>

      <div v-if="view !== 'records'" class="dashboard-charts">
        <section v-if="overview" class="dashboard-section">
          <h3>每日巡检趋势</h3>
          <p class="dashboard-muted">全部来源，按任务创建日期统计，包含演示和来源待核实的任务</p>
          <p v-if="!data.daily" class="dashboard-warning">每日趋势数据异常</p>
          <p v-else-if="!data.daily.length">暂无每日趋势数据</p>
          <template v-else>
            <div class="dashboard-trend" role="img" aria-label="每日巡检任务数量，具体值见每日明细">
              <div v-for="day in data.daily" :key="day.date" class="dashboard-trend-day" :title="day.date + '：' + day.tasks + '次'">
                <span>{{ day.tasks }}</span><div :style="{ height: day.tasks / maxTasks * 100 + 'px' }"></div><small>{{ day.date.slice(5) }}</small>
              </div>
            </div>
            <details>
              <summary>展开每日明细</summary>
              <div class="dashboard-table"><table>
                <thead><tr><th>日期</th><th>任务</th><th>成功</th><th>失败</th><th>人员轨迹</th><th>未戴头盔</th><th>RFID异常</th><th>物品记录</th></tr></thead>
                <tbody><tr v-for="day in data.daily" :key="day.date">
                  <td>{{ day.date }}</td><td>{{ day.tasks }}</td><td>{{ day.succeeded }}</td><td>{{ day.failed }}</td>
                  <td>{{ count(day.peopleTracks) }}</td><td>{{ count(day.noHelmet) }}</td>
                  <td>{{ count(day.rfidAbnormal) }}</td><td>{{ count(day.objects) }}</td>
                </tr></tbody>
              </table></div>
            </details>
          </template>
        </section>
        <section class="dashboard-section">
          <h3 v-if="overview">物品分类记录</h3>
          <div v-else class="dashboard-section-heading" data-testid="metric-objects">
            <h3>物品检测记录（不计入告警）</h3>
            <strong>{{ count(data.totals.objectRecords) }}<template v-if="typeof data.totals.objectRecords === 'number'"> 条</template></strong>
          </div>
          <p class="dashboard-muted">仅显示已落库的非人员类别，记录可能包含对同一物体的重复观测</p>
          <p v-if="!data.categories" class="dashboard-warning">物品分类数据异常</p>
          <p v-else-if="!data.categories.length">暂无物品分类数据</p>
          <div v-else class="dashboard-categories">
            <div v-for="category in data.categories" :key="category.label" class="dashboard-category">
              <div><span>{{ category.label }}</span><strong>{{ count(category.count) }} 条</strong></div>
              <meter :value="category.count" :max="maxCategory" aria-hidden="true">{{ category.count }}</meter>
            </div>
          </div>
          <p class="dashboard-muted">只展示已上报并保存的类别，暂无记录不代表未发现异常。</p>
        </section>
      </div>

      <section v-if="overview" class="dashboard-section" data-testid="task-summary">
        <div class="dashboard-section-heading">
          <h3>任务摘要</h3>
          <span v-if="tasks" class="dashboard-muted">所选日期内共 {{ count(tasks.total) }} 次<template v-if="summary.length"> · 仅展示首页前 {{ summary.length }} 条</template></span>
          <a v-bind="destination('records')" data-testid="all-records">查看全部 <ArrowRight :size="16" aria-hidden="true" /></a>
        </div>
        <p v-if="!tasks" class="dashboard-warning">{{ data.taskCountConflict ? '任务数量待核对' : '任务摘要暂不可用' }}</p>
        <p v-else-if="!summary.length">所选日期内暂无巡检任务</p>
        <ul v-else class="summary-list">
          <li v-for="task in summary" :key="task.id" data-testid="summary-row">
            <time :datetime="task.createdAt">{{ dashboardTime(task.createdAt) }}</time>
            <span class="summary-name"><b>{{ taskSource(task) }} · </b>{{ task.routeName || '未命名路线' }}<small v-if="timeIssues.has(task.id)"> · {{ timeIssues.get(task.id) }}</small></span>
            <span class="dashboard-status" :data-status="task.status">{{ statusText(task.status) }}</span>
          </li>
        </ul>
      </section>

      <section v-if="view === 'records' && tasks" class="dashboard-section" aria-labelledby="record-heading">
        <div class="dashboard-section-heading">
          <h3 id="record-heading" tabindex="-1">任务列表</h3>
          <span class="dashboard-muted">共 {{ count(tasks.total) }} 次<template v-if="pageCount > 1"> · 第 {{ tasks.page + 1 }} / {{ pageCount }} 页</template></span>
        </div>
        <p v-if="!tasks.items.length">所选日期内暂无巡检任务</p>
        <div v-else class="dashboard-table record-table"><table>
          <thead><tr><th>路线 / 任务编号</th><th>状态</th><th>创建时间</th><th>结束时间</th><th>失败码</th><th>报告</th></tr></thead>
          <tbody><tr v-for="task in tasks.items" :key="task.id">
            <td><b>{{ taskSource(task) }} · </b>{{ task.routeName || '未命名路线' }}<small class="dashboard-task-id">{{ task.id }}</small></td>
            <td><span class="dashboard-status" :data-status="['SUCCEEDED','FAILED','RUNNING','PAUSED'].includes(task.status) ? task.status : undefined">{{ recordStatus(task.status) }}</span></td>
            <td><span class="record-label">创建时间</span><time :datetime="task.createdAt" :title="task.createdAt">{{ dashboardTime(task.createdAt) }}</time><small v-if="timeIssues.has(task.id)" class="warning">{{ timeIssues.get(task.id) }}</small></td>
            <td><span class="record-label">结束时间</span><time v-if="task.finishedAt" :datetime="task.finishedAt">{{ dashboardTime(task.finishedAt) }}</time><template v-else>—</template></td>
            <td><span class="record-label">失败码</span>{{ task.failureCode || '—' }}</td>
            <td>
              <a v-if="canOpenReport(task.id)" data-testid="task-report" :href="reportHref(task.id)" target="_blank"
                rel="noopener noreferrer" :aria-label="'查看' + taskSource(task) + '任务 ' + task.id + ' 的报告（新标签页）'">
                {{ taskSource(task) === '演示' ? '查看演示报告' : '查看报告' }} <ExternalLink :size="14" aria-hidden="true" />
              </a>
              <span v-else class="dashboard-muted">报告链接不可用，请核对任务编号</span>
            </td>
          </tr></tbody>
        </table></div>
        <div v-if="pageCount > 1" class="dashboard-pagination">
          <button :disabled="!!pending || tasks.page === 0" @click="refresh(tasks.page - 1)">上一页</button>
          <span>第 {{ tasks.page + 1 }} / {{ pageCount }} 页</span>
          <button data-testid="tasks-next" :disabled="!!pending || tasks.page + 1 >= pageCount" @click="refresh(tasks.page + 1)">下一页</button>
        </div>
      </section>

      <details v-if="view === 'records'" class="dashboard-scope">
        <summary>记录口径</summary>
        <p>按任务创建日期查询，含首尾两天，状态取上次查询结果。仅统计当前平台留存的数据，同日的检测和读卡不自动归属于某次巡检。</p>
      </details>
      <template v-else>
        <p v-if="data.skippedRecords === undefined" class="dashboard-warning">无法核对有多少条记录未计入检测统计</p>
        <p v-else-if="data.skippedRecords" class="dashboard-warning">有 {{ data.skippedRecords }} 条记录损坏或字段不足，未计入检测统计，请核对原始档案。</p>
        <details class="dashboard-scope">
          <summary>数据口径</summary>
          <p>仅统计当前平台数据库留存的数据。检测记录尚无可靠的任务关联，不把同日检测归给某次巡检。</p>
          <p>人员按轨迹记录计数，物品按记录条数计数。RFID 标签登记不代表已确认画面人物身份。「暂无数据」表示缺少可用证据，0 不代表安全通过。</p>
        </details>
      </template>
    </template>
  </div>
</template>

<style scoped src="./dashboard.css"></style>
