<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import PersonnelEditor from './PersonnelEditor.vue'
import PersonnelImport from './PersonnelImport.vue'
import { consoleKey } from './store'
import {
  isAccount, leaveMessage, permissionDenied, PersonnelApi, uncertainWrite, validPage, type Account, type Page,
} from './personnel'
import { usePersonnelRecord } from './usePersonnelRecord'
import './personnel.css'

const emit = defineEmits<{ back: []; identity: [username: string | null] }>()
const store = inject(consoleKey)
const page = ref<HTMLElement>(), heading = ref<HTMLElement>(), editor = ref<InstanceType<typeof PersonnelEditor>>()
const user = ref<Account | null>(null)
const session = ref<'checking' | 'login' | 'failed' | 'ready'>('checking')
const username = ref(''), password = ref(''), notice = ref(''), writing = ref('')
const api = shallowRef(new PersonnelApi(expire))
const canEdit = computed(() => user.value?.role === 'ADMIN' || user.value?.role === 'REGISTRAR')
const people = ref<Page | null>(null)
const q = ref(''), organization = ref(''), department = ref(''), active = ref('')
const loadingList = ref(false), listError = ref(''), requestedPage = ref(0), filtered = ref(false)
const importOpen = ref(false), accountOpen = ref(false)
const accounts = ref<Account[]>([]), loadingAccounts = ref(false), accountMessage = ref('')
const accountName = ref(''), accountPassword = ref(''), accountRole = ref('VIEWER')
let listController: AbortController | undefined
let accountVersion = 0, disposed = false
const {
  record, dirty, pendingCard, blocked, cardsBlocked, photosBlocked, reset, start, readDetail, readCards,
  readPhotos, thumbnail, photoFailed, save, bind, unbind, replace, upload, removePhoto,
} = usePersonnelRecord(api, canEdit, writing, () => { void load(requestedPage.value, '档案已保存') })
const savedMessage = computed(() => {
  const item = record.value
  if (item?.message !== '档案已保存') return item?.message
  if (item.detail.error) return '档案已保存，详情刷新失败'
  if (item.cards.error) return '档案已保存，卡片刷新失败'
  if (item.photos.error) return '档案已保存，照片刷新失败'
  if (dirty.value) return '本次提交已保存，后续修改尚未保存'
  if (pendingCard.value) return '资料已保存，卡号尚未绑定'
  return item.message
})
const activeWrite = computed(() => !!writing.value)
const needsProtection = computed(() => dirty.value || pendingCard.value || record.value?.uncertain || activeWrite.value)

function allowLoss(action: string) {
  if (activeWrite.value) return false
  const text = leaveMessage(dirty.value, pendingCard.value, action, record.value?.uncertain)
  if (!text) return true
  const control = document.activeElement as HTMLElement | null
  const top = page.value?.scrollTop
  if (window.confirm(text)) return true
  control?.focus?.({ preventScroll: true })
  if (page.value && top !== undefined) page.value.scrollTop = top
  return false
}
function canLeave(target?: string) {
  return allowLoss(target ? `前往「${target}」` : '离开人员档案')
}
defineExpose({ canLeave })

function beforeUnload(event: BeforeUnloadEvent) {
  if (!needsProtection.value) return
  event.preventDefault()
  event.returnValue = true
}
watch(needsProtection, protect => {
  if (protect) window.addEventListener('beforeunload', beforeUnload)
  else window.removeEventListener('beforeunload', beforeUnload)
}, { flush: 'sync' })

function focusEditor() {
  const target = heading.value, container = page.value
  if (!target || !container) return
  if (target.getBoundingClientRect && container.getBoundingClientRect) {
    container.scrollTop += target.getBoundingClientRect().top - container.getBoundingClientRect().top - 24
  }
  if (!record.value?.id) editor.value?.focusName()
  else target.focus({ preventScroll: true })
}
function open(id = '') {
  if ((!id && !canEdit.value) || !user.value) return
  const action = !id ? '新增人员' : record.value?.id === id ? '重新加载当前档案' : '查看另一人档案'
  if (!allowLoss(action)) return
  start(id)
  const item = record.value
  void nextTick(() => { if (item === record.value) focusEditor() })
}

function clearSession() {
  api.value.dispose()
  listController?.abort()
  accountVersion++
  reset()
  user.value = null
  people.value = null
  accounts.value = []
  importOpen.value = accountOpen.value = loadingAccounts.value = false
  requestedPage.value = 0
  loadingList.value = filtered.value = false
  q.value = organization.value = department.value = active.value = ''
  username.value = password.value = accountName.value = accountPassword.value = ''
  accountRole.value = 'VIEWER'
  notice.value = writing.value = listError.value = accountMessage.value = ''
}
function signedOut(reason: string) {
  clearSession()
  emit('identity', null)
  store?.resetRfidAccess()
  api.value = new PersonnelApi(expire)
  session.value = 'login'
  notice.value = reason
}
function expire() {
  if (disposed) return
  signedOut(user.value ? '登录状态已失效，请重新登录' : writing.value === '正在登录' ? '登录失败，请核对账号和密码' : '')
}
async function checkSession() {
  const client = api.value
  session.value = 'checking'
  notice.value = ''
  try {
    const account = await client.request<Account>('/api/personnel-auth/me')
    if (disposed || client !== api.value) return
    if (!isAccount(account) || account.active === false) {
      signedOut('人员账号或访问权限无法核实，请重新登录')
      return
    }
    user.value = account
    emit('identity', account.username)
    session.value = 'ready'
    void load()
  } catch (error) {
    if (disposed || client !== api.value) return
    session.value = 'failed'
    notice.value = permissionDenied(error) ? '无权查看人员档案，请核对账号权限' : '人员服务不可用，请检查服务配置后重试'
  }
}
async function login() {
  if (session.value !== 'login' || writing.value) return
  const client = api.value
  writing.value = '正在登录'
  notice.value = ''
  try {
    await client.request('/api/personnel-auth/login', 'POST', new URLSearchParams({ username: username.value, password: password.value }))
    if (disposed || client !== api.value) return
    store?.resetRfidAccess()
    username.value = password.value = ''
    await checkSession()
  } catch (error) {
    if (disposed || client !== api.value) return
    notice.value = permissionDenied(error) ? '登录请求被拒绝，请核对账号权限' : '登录未完成，请检查人员服务后重试'
  } finally {
    if (!disposed && client === api.value) { writing.value = ''; password.value = '' }
  }
}
async function logout() {
  if (!user.value || !allowLoss('退出登录')) return
  const client = api.value
  writing.value = '正在退出登录'
  notice.value = ''
  try {
    await client.request('/api/personnel-auth/logout', 'POST', {})
    if (!disposed && client === api.value) signedOut('已退出登录')
  } catch {
    if (!disposed && client === api.value) {
      notice.value = '退出未完成，请重试'
      writing.value = ''
    }
  }
}

async function load(index = 0, success = '') {
  if (!user.value) return
  listController?.abort()
  listController = new AbortController()
  const { signal } = listController
  const params = new URLSearchParams({
    q: q.value, organization: organization.value, department: department.value, page: String(index), size: '25',
  })
  if (active.value) params.set('active', active.value)
  filtered.value = !!(q.value || organization.value || department.value || active.value)
  requestedPage.value = index
  loadingList.value = true
  listError.value = ''
  try {
    const result = await api.value.request<Page>(`/api/personnel?${params}`, 'GET', undefined, signal)
    if (signal.aborted) return
    if (!validPage(result, index)) throw new Error('列表字段不完整')
    people.value = result
  } catch (error) {
    if (signal.aborted) return
    people.value = null
    listError.value = permissionDenied(error) ? '无权查看人员列表' : success ? success + '，列表刷新失败' : '人员列表读取失败'
  } finally {
    if (!signal.aborted) loadingList.value = false
  }
}

async function loadAccounts() {
  if (user.value?.role !== 'ADMIN') return
  const version = ++accountVersion
  accountOpen.value = true
  loadingAccounts.value = true
  accountMessage.value = ''
  try {
    const result = await api.value.request<Account[]>('/api/personnel-auth/accounts')
    if (version !== accountVersion) return
    if (!Array.isArray(result) || !result.every(isAccount)) throw new Error('账号字段不完整')
    accounts.value = result
  } catch (error) {
    if (version !== accountVersion) return
    accounts.value = []
    accountMessage.value = permissionDenied(error) ? '无权查看账号列表' : '账号列表读取失败，请重试'
  } finally {
    if (version === accountVersion) loadingAccounts.value = false
  }
}
async function manageAccount(account?: Account) {
  if (user.value?.role !== 'ADMIN' || writing.value || loadingAccounts.value) return
  const disablingSelf = account?.username === user.value.username && account.active
  if (disablingSelf && needsProtection.value) {
    if (!allowLoss('停用当前账号并退出登录')) return
  } else if (account && !window.confirm('确认修改账号启用状态？停用会使该账号会话失效。')) return
  const client = api.value
  writing.value = account ? '正在修改账号状态' : '正在创建账号'
  accountMessage.value = ''
  try {
    if (account) {
      await client.request(`/api/personnel-auth/accounts/${encodeURIComponent(account.username)}`, 'PUT',
        { active: !account.active, role: account.role })
    } else {
      await client.request('/api/personnel-auth/accounts', 'POST',
        { username: accountName.value, password: accountPassword.value, role: accountRole.value })
    }
    if (disposed || client !== api.value) return
    if (disablingSelf) { signedOut('当前账号已停用'); return }
    if (!account) { accountName.value = accountPassword.value = ''; accountRole.value = 'VIEWER' }
    void loadAccounts()
  } catch (error) {
    if (disposed || client !== api.value) return
    accountMessage.value = permissionDenied(error) ? '无权修改账号' : uncertainWrite(error)
      ? '账号操作结果待核对，请先重新读取账号列表' : '账号操作失败，请核对输入'
  } finally {
    if (!disposed && client === api.value) writing.value = ''
  }
}

onMounted(checkSession)
onBeforeUnmount(() => {
  disposed = true
  clearSession()
  window.removeEventListener('beforeunload', beforeUnload)
})
</script>

<template>
  <div ref="page" class="personnel-page">
    <header class="personnel-heading">
      <h1>人员档案</h1>
      <button type="button" @click="emit('back')">返回实时工作台</button>
    </header>
    <p v-if="notice" :role="notice === '已退出登录' ? 'status' : 'alert'" class="personnel-notice">{{ notice }}</p>
    <p v-if="session === 'checking'" role="status">正在检查登录状态…</p>
    <button v-else-if="session === 'failed'" @click="checkSession">重新检查登录状态</button>
    <form v-else-if="session === 'login'" class="personnel-card personnel-fields personnel-login" @submit.prevent="login">
      <h2>人员管理登录</h2>
      <label>账号<input v-model="username" autocomplete="username" required :disabled="activeWrite"></label>
      <label>密码<input name="personnel-password" v-model="password" type="password"
        autocomplete="current-password" required :disabled="activeWrite"></label>
      <button class="primary" :disabled="activeWrite">{{ writing || '登录' }}</button>
      <small>首个管理员需在服务器本地初始化，不使用默认密码。</small>
    </form>
    <template v-else-if="user">
      <div class="personnel-actions">
        <span>{{ user.username }} · {{ user.role }}</span>
        <button :disabled="activeWrite" @click="logout">退出</button>
        <button v-if="canEdit" data-testid="people-new" class="primary" :disabled="activeWrite" @click="open()">新增人员</button>
        <button v-if="canEdit" data-testid="people-import" :disabled="activeWrite" :aria-expanded="importOpen"
          @click="importOpen = !importOpen">批量登记</button>
        <button v-if="user.role === 'ADMIN'" :disabled="activeWrite || loadingAccounts" @click="loadAccounts">账号管理</button>
        <span v-if="dirty" class="personnel-tag">资料有修改</span>
        <span v-if="pendingCard" class="personnel-tag">卡号尚未绑定</span>
        <button v-if="record" @click="focusEditor">回到编辑处</button>
      </div>
      <p v-if="writing" class="personnel-notice" role="status">{{ writing }}，请等待操作完成后再离开。</p>
      <form class="personnel-actions personnel-query" @submit.prevent="load()">
        <input v-model="q" aria-label="姓名或工号" placeholder="姓名／工号">
        <input v-model="organization" aria-label="所属单位" placeholder="所属单位">
        <input v-model="department" aria-label="部门" placeholder="部门">
        <select v-model="active" aria-label="启用状态">
          <option value="">全部状态</option><option value="true">启用</option><option value="false">停用</option>
        </select>
        <button>查询</button>
      </form>
      <PersonnelImport v-if="importOpen && canEdit" :api="api" :disabled="activeWrite"
        @committing="writing = $event ? '正在提交导入' : ''" @done="load(0, '导入完成')" />
      <section class="personnel-card personnel-list">
        <h2>人员列表 <small v-if="people && !loadingList">共 {{ people.total }} 人</small></h2>
        <p v-if="loadingList" role="status">正在读取人员列表…</p>
        <div v-if="listError" class="personnel-actions">
          <span role="alert">{{ listError }}</span><button @click="load(requestedPage)">重试查询</button>
        </div>
        <template v-else-if="people">
          <div v-if="people.items.length" class="personnel-table">
            <table>
              <thead><tr><th>姓名</th><th>工号</th><th>单位／部门</th><th>状态</th><th>操作</th></tr></thead>
              <tbody>
                <tr v-for="person in people.items" :key="person.id">
                  <td>{{ person.name }}</td><td>{{ person.employeeNo || '—' }}</td>
                  <td>{{ person.organization }} / {{ person.department }}</td><td>{{ person.active ? '启用' : '停用' }}</td>
                  <td><button :disabled="activeWrite || loadingList" @click="open(person.id)">查看{{ canEdit ? '／编辑' : '' }}</button></td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else-if="!loadingList">{{ people.total ? '本页没有人员' : filtered ? '没有匹配人员' : canEdit ? '暂无人员，可新增或导入登记。' : '暂无人员' }}</p>
          <div class="personnel-actions">
            <button :disabled="loadingList || people.page === 0" @click="load(people.page - 1)">上一页</button>
            <span>第 {{ people.page + 1 }} 页 · 每页{{ people.size }}人</span>
            <button data-testid="people-next" :disabled="loadingList || (people.page + 1) * people.size >= people.total"
              @click="load(people.page + 1)">下一页</button>
          </div>
        </template>
      </section>

      <section v-if="record" class="personnel-card personnel-detail">
        <div class="personnel-heading">
          <h2 ref="heading" tabindex="-1">{{ record.id ? '人员详情' : '新增人员' }}</h2>
          <button v-if="record.id" :disabled="activeWrite" @click="open(record.id)">重新加载并核对</button>
        </div>
        <p v-if="record.forbidden" role="alert">无权查看人员详情</p>
        <template v-else>
          <p v-if="writing" role="status">{{ writing }}，请稍候…</p>
          <p v-if="savedMessage" class="personnel-notice"
            :role="record.failed || record.detail.error || record.cards.error || record.photos.error ? 'alert' : 'status'">{{ savedMessage }}</p>
          <p v-if="dirty" class="personnel-tag">有未保存的档案修改，卡片和照片操作不会清除这些草稿。</p>
          <p v-if="pendingCard" class="personnel-tag">还有未绑定的卡号</p>
          <p v-if="record.detail.loading" role="status">正在读取档案，请稍候…</p>
          <div v-else-if="record.detail.error" class="personnel-actions">
            <span role="alert">{{ record.detail.error }}</span><button @click="readDetail(record)">重试读取档案</button>
          </div>
          <PersonnelEditor v-if="record.saved" ref="editor" :value="record.draft" :readonly="!canEdit"
            :disabled="blocked || !dirty" :saving="writing === '正在保存资料'"
            @change="record.draft = $event" @save="save" />
          <template v-if="record.id">
            <p class="muted">人员编号 {{ record.id }} · 修订 {{ record.revision ?? '待核实' }}</p>
            <h3>RFID 及换卡历史</h3>
            <p v-if="record.cards.loading" role="status">正在读取卡片…</p>
            <div v-else-if="record.cards.error" class="personnel-actions">
              <span role="alert">{{ record.cards.error }}</span><button @click="readCards(record)">重试读取卡片</button>
            </div>
            <p v-else-if="!record.cards.items.length">未绑卡</p>
            <ul v-else>
              <li v-for="card in record.cards.items" :key="card.id">
                {{ card.epc }} · {{ card.unboundAt ? '已解绑 ' + card.unboundAt : '当前绑定' }}
                <template v-if="canEdit && !card.unboundAt">
                  <button :disabled="cardsBlocked" @click="replace(card)">换卡</button>
                  <button :disabled="cardsBlocked" @click="unbind(card)">解绑</button>
                </template>
              </li>
            </ul>
            <div v-if="canEdit" class="personnel-actions">
              <input v-model="record.epc" aria-label="待绑定 EPC" placeholder="输入读到的EPC"
                :disabled="!record.saved || record.cards.loading || !!record.cards.error">
              <button :disabled="cardsBlocked || !record.epc.trim()" @click="bind">绑定卡片</button>
            </div>
            <h3>登记照片 <template v-if="!record.photos.loading && !record.photos.error">{{ record.photos.items.length }} / 5</template></h3>
            <p v-if="record.photos.loading" role="status">正在加载照片…</p>
            <div v-else-if="record.photos.error" class="personnel-actions">
              <span role="alert">{{ record.photos.error }}</span><button @click="readPhotos(record)">重试读取照片</button>
            </div>
            <p v-else-if="!record.photos.items.length">照片未录入，这不代表人员身份异常。</p>
            <div v-else class="personnel-photos">
              <figure v-for="photo in record.photos.items" :key="photo.id">
                <img v-if="photo.url" :src="photo.url" alt="受控登记照片" @error="photoFailed(photo)">
                <span v-else-if="photo.loading" role="status">正在加载缩略图…</span>
                <template v-else-if="photo.error">
                  <span role="alert">{{ photo.error }}</span><button @click="thumbnail(record, photo)">重试缩略图</button>
                </template>
                <figcaption>{{ photo.createdAt }}</figcaption>
                <button v-if="canEdit" :disabled="photosBlocked" @click="removePhoto(photo)">删除照片</button>
              </figure>
            </div>
            <label v-if="canEdit">上传 JPEG／PNG，单张不超过 5 MiB
              <input type="file" accept="image/jpeg,image/png" :disabled="photosBlocked || record.photos.items.length >= 5" @change="upload">
            </label>
          </template>
        </template>
      </section>

      <section v-if="accountOpen && user.role === 'ADMIN'" class="personnel-card">
        <h2>账号管理</h2>
        <p v-if="loadingAccounts" role="status">正在读取账号列表…</p>
        <p v-if="accountMessage" role="alert">{{ accountMessage }}</p>
        <ul>
          <li v-for="account in accounts" :key="account.username">
            {{ account.username }} · {{ account.role }} · {{ account.active ? '启用' : '停用' }}
            <button :disabled="activeWrite || loadingAccounts" @click="manageAccount(account)">{{ account.active ? '停用' : '启用' }}</button>
          </li>
        </ul>
        <form class="personnel-actions" @submit.prevent="manageAccount()">
          <input v-model="accountName" placeholder="新账号" aria-label="新账号" :disabled="activeWrite" required>
          <input v-model="accountPassword" type="password" placeholder="初始密码（至少12位）"
            aria-label="初始密码" required minlength="12" autocomplete="new-password" :disabled="activeWrite">
          <select v-model="accountRole" aria-label="账号角色" :disabled="activeWrite">
            <option>VIEWER</option><option>REGISTRAR</option><option>ADMIN</option>
          </select>
          <button :disabled="activeWrite || loadingAccounts">创建账号</button>
        </form>
      </section>
    </template>
  </div>
</template>
