<script setup lang="ts">
const emit = defineEmits<{ back: [] }>()
import {computed,onMounted,onUnmounted,ref} from 'vue'
import PersonnelEditor from './PersonnelEditor.vue'
import PersonnelImport from './PersonnelImport.vue'
import {PersonnelApi,PersonnelError,emptyPerson,type Person,type PersonDraft,type Page,type Account,type Card,type Photo} from './personnel'
const api=new PersonnelApi(),user=ref<Account|null>(null),username=ref(''),password=ref(''),notice=ref(''),busy=ref(false)
const people=ref<Page>({items:[],total:0,page:0,size:25}),q=ref(''),organization=ref(''),department=ref(''),active=ref('')
const editing=ref(false),selected=ref<Person|null>(null),draft=ref<PersonDraft>(emptyPerson()),cards=ref<Card[]>([]),photos=ref<(Photo&{url?:string})[]>([]),epc=ref(''),importOpen=ref(false),accounts=ref<Account[]>([])
const accountName=ref(''),accountPassword=ref(''),accountRole=ref('VIEWER')
const canEdit=computed(()=>user.value?.role==='ADMIN'||user.value?.role==='REGISTRAR')
const detailLoading=ref(false),detailConflict=ref(false),liveDraft=ref<PersonDraft>(emptyPerson())
const fields=(value:PersonDraft|null)=>({name:value?.name||'',employeeNo:value?.employeeNo||'',organization:value?.organization||'',department:value?.department||'',notes:value?.notes||'',active:value?.active??true})
const dirty=computed(()=>editing.value&&JSON.stringify(fields(liveDraft.value))!==JSON.stringify(fields(selected.value)))
const detailBusy=computed(()=>busy.value||detailLoading.value||detailConflict.value)
let generation=0,detailGeneration=0,disposed=false
function clearImages(){for(const p of photos.value)if(p.url)URL.revokeObjectURL(p.url);photos.value=[]}
function fail(error:unknown){notice.value=(error as Error).message;if(error instanceof PersonnelError&&error.status===401){detailGeneration++;generation++;detailLoading.value=false;user.value=null;editing.value=false;clearImages();people.value={items:[],total:0,page:0,size:25}}}
async function run(action:()=>Promise<void>){if(busy.value)return;busy.value=true;notice.value='';try{await action()}catch(e){fail(e)}finally{busy.value=false}}
async function load(page=0){const g=++generation;const params=new URLSearchParams({q:q.value,organization:organization.value,department:department.value,page:String(page),size:'25'});if(active.value)params.set('active',active.value)
  try{const result=await api.request<Page>(`/api/personnel?${params}`);if(!disposed&&g===generation)people.value=result}catch(e){if(g===generation)fail(e)}}
async function init(){try{user.value=await api.request('/api/personnel-auth/me');await load()}catch(e){fail(e)}}
async function login(){await run(async()=>{await api.request('/api/personnel-auth/login','POST',new URLSearchParams({username:username.value,password:password.value}));password.value='';await init()})}
async function logout(){await run(async()=>{await api.request('/api/personnel-auth/logout','POST',{});detailGeneration++;generation++;user.value=null;people.value={items:[],total:0,page:0,size:25};editing.value=false;accounts.value=[];clearImages()})}
function create(){if(dirty.value&&!confirm('有未保存的修改，放弃后新建人员？'))return;detailGeneration++;detailLoading.value=false;detailConflict.value=false;selected.value=null;draft.value=emptyPerson();liveDraft.value=emptyPerson();cards.value=[];clearImages();editing.value=true}
async function open(person:Person,preserveDraft=false,afterSave=false){
  if(!preserveDraft&&!afterSave&&dirty.value&&!confirm('有未保存的修改，放弃并重新加载档案？'))return
  const g=++detailGeneration;selected.value=person;detailLoading.value=true;detailConflict.value=false
  if(!preserveDraft){draft.value={...person};liveDraft.value={...person}}
  editing.value=true;cards.value=[];clearImages()
  try{const [current,c,p]=await Promise.all([api.request<Person>(`/api/personnel/${person.id}`),api.request<Card[]>(`/api/personnel/${person.id}/cards`),api.request<Photo[]>(`/api/personnel/${person.id}/photos`)])
    if(disposed||g!==detailGeneration)return;selected.value=current
    if(preserveDraft){if(current.revision!==person.revision+1){detailConflict.value=true;notice.value='档案还发生了其他变更，草稿已保留；请重新加载核对后保存。'}}
    else {draft.value={...current};liveDraft.value={...current}}
    cards.value=c;photos.value=p
    for(const photo of p){const url=await api.image(person.id,photo.id);if(disposed||g!==detailGeneration){URL.revokeObjectURL(url);return}const row=photos.value.find(x=>x.id===photo.id);if(row)row.url=url}
  }catch(e){if(g===detailGeneration)fail(e)}finally{if(g===detailGeneration)detailLoading.value=false}}
async function save(value:PersonDraft){if(detailLoading.value||detailConflict.value)return;await run(async()=>{const current=selected.value;const result=await api.request<Person>(current?`/api/personnel/${current.id}`:'/api/personnel',current?'PUT':'POST',current?{...value,revision:current.revision}:value);await open(result,false,true);await load(people.value.page);notice.value='档案已保存'})}
async function bind(){if(!selected.value||!epc.value.trim()||detailBusy.value)return;await run(async()=>{const p=selected.value!;await api.request(`/api/personnel/${p.id}/cards`,'POST',{epc:epc.value,revision:p.revision});epc.value='';await open(p,true)})}
async function unbind(card:Card){if(!selected.value||detailBusy.value||!confirm(`确认解绑 ${card.epc}？历史记录会保留。`))return;await run(async()=>{const p=selected.value!;await api.request(`/api/personnel/${p.id}/cards/${card.id}?revision=${p.revision}`,'DELETE');await open(p,true)})}
async function replace(card:Card){if(!selected.value||detailBusy.value)return;const next=prompt('输入新卡EPC（换卡在一个事务内完成）');if(!next)return;await run(async()=>{const p=selected.value!;await api.request(`/api/personnel/${p.id}/cards/replace`,'POST',{bindingId:card.id,epc:next,revision:p.revision});await open(p,true)})}
async function upload(event:Event){const file=(event.target as HTMLInputElement).files?.[0];if(!file||!selected.value||detailBusy.value)return
  if(file.size>5*1024*1024){notice.value='单张照片不能超过5MiB';return}
  await run(async()=>{const p=selected.value!;const form=new FormData();form.append('file',file);form.append('revision',String(p.revision));await api.request(`/api/personnel/${p.id}/photos`,'POST',form);await open(p,true)})}
async function removePhoto(photo:Photo){if(!selected.value||detailBusy.value||!confirm('确认删除这张登记照片？此操作不修改历史巡检证据。'))return;await run(async()=>{const p=selected.value!;await api.request(`/api/personnel/${p.id}/photos/${photo.id}?revision=${p.revision}`,'DELETE');await open(p,true)})}
async function loadAccounts(){await run(async()=>{accounts.value=await api.request('/api/personnel-auth/accounts')})}
async function addAccount(){await run(async()=>{await api.request('/api/personnel-auth/accounts','POST',{username:accountName.value,password:accountPassword.value,role:accountRole.value});accountPassword.value='';accounts.value=await api.request('/api/personnel-auth/accounts')})}
async function toggleAccount(account:Account){if(!confirm('确认修改账号启用状态？停用会使该账号会话失效。'))return;await run(async()=>{await api.request(`/api/personnel-auth/accounts/${encodeURIComponent(account.username)}`,'PUT',{active:!account.active,role:account.role});accounts.value=await api.request('/api/personnel-auth/accounts')})}
onMounted(init);onUnmounted(()=>{disposed=true;generation++;detailGeneration++;api.dispose();clearImages();password.value='';accountPassword.value=''})
</script>
<template><div class="personnel-page"><header class="personnel-heading"><div><h1>人员档案</h1><p>管理人员登记照片和 RFID 绑定。</p></div><button type="button" @click="emit('back')">返回驾驶台</button></header>
  <p v-if="notice" role="alert" class="personnel-notice">{{notice}}</p>
  <form v-if="!user" class="personnel-card personnel-fields" @submit.prevent="login"><h2>人员管理登录</h2><label>账号<input v-model="username" autocomplete="username" required></label><label>密码<input name="personnel-password" v-model="password" type="password" autocomplete="current-password" required></label><button :disabled="busy">登录</button><small>首个管理员需在服务器本地初始化，不使用默认密码。</small></form>
  <template v-else><div class="personnel-actions"><span>{{user.username}} · {{user.role}}</span><button :disabled="busy" @click="logout">退出</button><button v-if="canEdit" data-testid="people-new" :disabled="busy" @click="create">新增人员</button><button v-if="canEdit" data-testid="people-import" @click="importOpen=!importOpen">批量登记</button><button v-if="user.role==='ADMIN'" @click="loadAccounts">账号管理</button></div>
    <form class="personnel-actions" @submit.prevent="load(0)"><input v-model="q" placeholder="姓名／工号"><input v-model="organization" placeholder="所属单位"><input v-model="department" placeholder="部门"><select v-model="active"><option value="">全部状态</option><option value="true">启用</option><option value="false">停用</option></select><button>查询</button></form>
    <PersonnelImport v-if="importOpen&&canEdit" :api="api" @done="load(0)"/>
    <section class="personnel-card"><h2>人员列表 <small>共 {{people.total}} 人</small></h2><div class="personnel-table"><table><thead><tr><th>姓名</th><th>工号</th><th>单位／部门</th><th>状态</th><th>操作</th></tr></thead><tbody><tr v-for="person in people.items" :key="person.id"><td>{{person.name}}</td><td>{{person.employeeNo||'—'}}</td><td>{{person.organization}} / {{person.department}}</td><td>{{person.active?'启用':'停用'}}</td><td><button :disabled="busy" @click="open(person)">查看{{canEdit?'／编辑':''}}</button></td></tr></tbody></table></div><p v-if="people.total===0">暂无人员，可新增或导入登记。</p><div class="personnel-actions"><button :disabled="people.page===0" @click="load(people.page-1)">上一页</button><span>第 {{people.page+1}} 页 · 每页25人</span><button data-testid="people-next" :disabled="(people.page+1)*25>=people.total" @click="load(people.page+1)">下一页</button></div></section>
    <section v-if="editing" class="personnel-card"><h2>{{selected?'人员详情':'新增人员'}}</h2><p v-if="detailLoading">正在读取档案，请稍候…</p><p v-if="dirty">有未保存的档案修改；卡片和照片操作不会清除这些草稿。</p><button v-if="detailConflict&&selected" @click="open(selected)">重新加载并核对</button><PersonnelEditor :value="draft" :busy="detailBusy" :readonly="!canEdit" @change="liveDraft=$event" @save="save"/>
      <template v-if="selected"><p class="muted">人员编号 {{selected.id}} · 修订 {{selected.revision}}</p><h3>RFID及换卡历史</h3><p v-if="!cards.length">未绑卡</p><ul><li v-for="card in cards" :key="card.id">{{card.epc}} · {{card.unboundAt?'已解绑 '+card.unboundAt:'当前绑定'}} <template v-if="canEdit&&!card.unboundAt"><button :disabled="busy" @click="replace(card)">换卡</button><button :disabled="busy" @click="unbind(card)">解绑</button></template></li></ul><div v-if="canEdit" class="personnel-actions"><input v-model="epc" placeholder="输入读到的EPC"><button :disabled="busy||!epc.trim()" @click="bind">绑定卡片</button></div>
      <h3>登记照片 {{photos.length}} / 5</h3><p v-if="!photos.length">照片未录入；这不代表人员身份异常。</p><div class="personnel-photos"><figure v-for="photo in photos" :key="photo.id"><img v-if="photo.url" :src="photo.url" alt="受控登记照片"><figcaption>{{photo.createdAt}}</figcaption><button v-if="canEdit" :disabled="busy" @click="removePhoto(photo)">删除照片</button></figure></div><label v-if="canEdit">上传JPEG／PNG，单张≤5MiB<input type="file" accept="image/jpeg,image/png" :disabled="busy||photos.length>=5" @change="upload"></label></template>
    </section>
    <section v-if="accounts.length&&user.role==='ADMIN'" class="personnel-card"><h2>账号管理</h2><ul><li v-for="account in accounts" :key="account.username">{{account.username}} · {{account.role}} · {{account.active?'启用':'停用'}} <button :disabled="busy" @click="toggleAccount(account)">{{account.active?'停用':'启用'}}</button></li></ul><form class="personnel-actions" @submit.prevent="addAccount"><input v-model="accountName" placeholder="新账号" required><input v-model="accountPassword" type="password" placeholder="初始密码（至少12位）" required minlength="12" autocomplete="new-password"><select v-model="accountRole"><option>VIEWER</option><option>REGISTRAR</option><option>ADMIN</option></select><button :disabled="busy">创建账号</button></form></section>
  </template></div></template>
<style scoped>
.personnel-page{max-width:1350px;margin:auto;padding:24px;height:100%;overflow:auto}.personnel-heading,.personnel-actions{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.personnel-heading{justify-content:space-between}.personnel-card{background:var(--panel-bg,#162332);border:1px solid #35495d;border-radius:10px;padding:20px;margin:16px 0}.personnel-fields{display:grid;gap:14px;max-width:720px}.personnel-fields:deep(label){display:grid;gap:6px}.personnel-fields:deep(input),input,select,textarea{padding:9px;background:#101b28;color:inherit;border:1px solid #42576b;border-radius:5px}.personnel-actions{margin:12px 0}.personnel-table{overflow:auto}table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:12px;border-bottom:1px solid #35495d}.personnel-notice{padding:12px;background:#443821}.personnel-photos{display:flex;gap:16px;flex-wrap:wrap}.personnel-photos img{width:128px;height:128px;object-fit:contain}.personnel-photos figure{margin:0;max-width:180px}.personnel-photos figcaption{font-size:11px;overflow-wrap:anywhere}.muted{opacity:.7;font-size:12px}
</style>
