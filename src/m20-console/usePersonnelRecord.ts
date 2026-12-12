import { computed, ref, type Ref } from 'vue'
import {
  afterSave, emptyPerson, hasChanges, matchesSubmission, permissionDenied, personFields, PersonnelError, uncertainWrite, validId, validPerson,
  type Card, type Person, type PersonDraft, type PersonnelApi, type Photo,
} from './personnel'

type LoadState = { loading: boolean; error: string; version: number }
type PhotoRow = Photo & { loading: boolean; error: string; url?: string }
interface RecordState {
  id: string
  revision: number | null
  expectedRevision: number | null
  saved: PersonDraft | null
  draft: PersonDraft
  epc: string
  detail: LoadState
  cards: LoadState & { items: Card[] }
  photos: LoadState & { items: PhotoRow[] }
  conflict: boolean
  uncertain: boolean
  forbidden: boolean
  message: string
  failed: boolean
}
const loadState = (): LoadState => ({ loading: false, error: '', version: 0 })
const path = (item: RecordState) => '/api/personnel/' + encodeURIComponent(item.id)
const unverified = (state: LoadState) => state.loading || !!state.error
function clearPhotos(item: RecordState) {
  for (const photo of item.photos.items) if (photo.url) URL.revokeObjectURL(photo.url)
  item.photos.items = []
}

export function usePersonnelRecord(api: Ref<PersonnelApi>, canEdit: Readonly<Ref<boolean>>,
  writing: Ref<string>, reloadList: () => void) {
  const record = ref<RecordState | null>(null)
  let reads: AbortController | undefined
  const dirty = computed(() => {
    const item = record.value
    return !!item?.saved && hasChanges(item.draft, item.saved)
  })
  const pendingCard = computed(() => !!record.value?.id && !!record.value.epc.trim())
  const blocked = computed(() => {
    const item = record.value
    return !item || !canEdit.value || !!writing.value || !item.saved || item.forbidden || item.conflict
      || item.uncertain || unverified(item.detail) || (!!item.id && item.revision === null)
  })
  const cardsBlocked = computed(() => blocked.value || !record.value?.id || unverified(record.value.cards))
  const photosBlocked = computed(() => blocked.value || !record.value?.id || unverified(record.value.photos))

  function reset() {
    reads?.abort()
    if (record.value) clearPhotos(record.value)
    record.value = null
  }
  function start(id = '') {
    reset()
    reads = new AbortController()
    record.value = {
      id, revision: null, expectedRevision: null, saved: id ? null : emptyPerson(),
      draft: emptyPerson(), epc: '', message: '', failed: false, forbidden: false, conflict: false, uncertain: false,
      detail: loadState(), cards: { ...loadState(), items: [] }, photos: { ...loadState(), items: [] },
    }
    if (id) refresh(record.value)
  }

  // A retry owns only its section. Replacing the record invalidates every outstanding read.
  async function read<T>(item: RecordState, state: LoadState, suffix: string, message: string,
    apply: (result: T) => void) {
    const version = ++state.version
    const current = () => item === record.value && version === state.version && !item.forbidden
    state.loading = true
    state.error = ''
    try {
      const value = await api.value.request<T>(path(item) + suffix, 'GET', undefined, reads?.signal)
      if (current()) apply(value)
    } catch (error) {
      if (!current()) return
      state.error = permissionDenied(error) ? '无权查看该项信息' : message
      if (permissionDenied(error) && !suffix) {
        reset()
        record.value = { ...item, forbidden: true, saved: null, draft: emptyPerson(), epc: '', message: '',
          cards: { ...loadState(), items: [] }, photos: { ...loadState(), items: [] } }
      }
    } finally {
      if (current()) state.loading = false
    }
  }
  function readDetail(item: RecordState) {
    return read<Person>(item, item.detail, '', '档案读取失败，当前修订号未核实', person => {
      if (!validPerson(person, item.id)) throw new Error('档案字段不完整')
      if (!item.saved) {
        item.draft = personFields(person)
        item.saved = personFields(person)
      } else if (person.revision !== item.expectedRevision || hasChanges(person, item.saved)) {
        item.conflict = true
        item.failed = true
        item.message = '档案还发生了其他变更，草稿已保留，请重新加载核对版本'
        return
      }
      item.revision = person.revision
    })
  }
  function readCards(item: RecordState) {
    item.cards.items = []
    return read<Card[]>(item, item.cards, '/cards', '卡片读取失败，暂无法核实绑定关系', cards => {
      if (!Array.isArray(cards) || cards.some(card => !validId(card?.id) || typeof card.epc !== 'string' || !card.epc.trim()
        || (card.unboundAt != null && typeof card.unboundAt !== 'string'))) throw new Error('卡片字段不完整')
      item.cards.items = cards
    })
  }
  function photoFailed(photo: PhotoRow) {
    if (photo.url) URL.revokeObjectURL(photo.url)
    photo.url = undefined
    photo.error = '缩略图读取失败'
  }
  async function thumbnail(item: RecordState, photo: PhotoRow) {
    if (photo.loading || photo.url) return
    const current = () => record.value === item && item.photos.items.includes(photo)
    photo.loading = true
    photo.error = ''
    try {
      const url = await api.value.image(item.id, photo.id, reads?.signal)
      if (current()) photo.url = url
      else URL.revokeObjectURL(url)
    } catch (error) {
      if (current()) photo.error = permissionDenied(error) ? '无权查看缩略图' : '缩略图读取失败'
    } finally {
      if (current()) photo.loading = false
    }
  }
  function readPhotos(item: RecordState) {
    clearPhotos(item)
    return read<Photo[]>(item, item.photos, '/photos', '照片列表读取失败，暂无法核实照片数量', photos => {
      if (!Array.isArray(photos) || photos.some(photo => !validId(photo?.id))) throw new Error('照片字段不完整')
      item.photos.items = photos.map(photo => ({ id: photo.id, size: photo.size, createdAt: photo.createdAt, loading: false, error: '' }))
      for (const photo of item.photos.items) void thumbnail(item, photo)
    })
  }
  function refresh(item: RecordState, area: 'all' | 'cards' | 'photos' = 'all') {
    void readDetail(item)
    if (area !== 'photos') void readCards(item)
    if (area !== 'cards') void readPhotos(item)
  }
  function writeError(item: RecordState, error: unknown, action: string) {
    item.failed = true
    if (permissionDenied(error)) item.message = '无权修改此项，请联系管理员核对权限'
    else if (error instanceof PersonnelError && (error.status === 409 || error.status === 412)) {
      item.conflict = !!item.id
      item.message = '档案版本或登记信息冲突，请核对后再操作。' + error.message
    } else if (uncertainWrite(error)) {
      item.uncertain = true
      item.message = (action === '保存资料' ? '保存' : action) + '结果待核对，请先查询档案，勿重复提交。写入可能已生效。'
    } else {
      item.message = action + '未完成，请核对输入。' + (error as Error).message
    }
  }
  async function write(action: string, submit: (item: RecordState) => Promise<void>) {
    const item = record.value
    if (!item || blocked.value) return
    writing.value = '正在' + action
    item.message = ''
    item.failed = false
    try { await submit(item) }
    catch (error) { if (item === record.value) writeError(item, error, action) }
    finally { if (item === record.value) writing.value = '' }
  }
  async function save(value: PersonDraft) {
    if (!dirty.value || !value.name.trim()) return
    const submitted = personFields(value)
    await write('保存资料', async item => {
      const result = item.id
        ? await api.value.request<Person>(path(item), 'PUT', { ...submitted, revision: item.revision })
        : await api.value.request<Person>('/api/personnel', 'POST', submitted)
      if (record.value !== item) return
      if (!validPerson(result, item.id) || !matchesSubmission(result, submitted)
        || (item.revision !== null && result.revision <= item.revision)) {
        throw new Error('保存结果无法核实')
      }
      item.draft = afterSave(item.draft, submitted, result)
      item.saved = personFields(result)
      item.id = result.id
      item.revision = item.expectedRevision = result.revision
      item.message = '档案已保存'
      refresh(item)
      reloadList()
    })
  }
  function amend(area: 'cards' | 'photos', action: string, method: string, suffix: string, data?: object, epc?: string) {
    if (area === 'cards' ? cardsBlocked.value : photosBlocked.value) return
    return write(action, async item => {
      const revision = item.revision!
      const body = method === 'DELETE' ? undefined : data instanceof FormData ? data : { ...data, revision }
      const url = path(item) + '/' + area + suffix + (method === 'DELETE' ? '?revision=' + revision : '')
      await api.value.request(url, method, body)
      if (record.value !== item) return
      if (epc && item.epc === epc) item.epc = ''
      item.message = action + '完成'
      item.expectedRevision = revision + 1
      item.revision = null
      refresh(item, area)
    })
  }
  function bind() {
    const epc = record.value?.epc
    if (epc?.trim()) return amend('cards', '绑定卡片', 'POST', '', { epc }, epc)
  }
  function unbind(card: Card) {
    if (cardsBlocked.value || card.unboundAt || !window.confirm('确认解绑这张卡片？历史记录会保留。')) return
    return amend('cards', '解绑卡片', 'DELETE', '/' + encodeURIComponent(card.id))
  }
  function replace(card: Card) {
    if (cardsBlocked.value || card.unboundAt) return
    const epc = window.prompt('输入新卡 EPC（换卡在一个事务内完成）')
    if (epc?.trim()) return amend('cards', '换卡', 'POST', '/replace', { bindingId: card.id, epc })
  }
  function upload(event: Event) {
    const input = event.target as HTMLInputElement, file = input.files?.[0], item = record.value
    if (!file || !item || photosBlocked.value || item.photos.items.length >= 5) return
    input.value = ''
    if (file.size > 5 * 1024 * 1024) { item.failed = true; item.message = '单张照片不能超过 5 MiB'; return }
    const body = new FormData()
    body.append('file', file)
    body.append('revision', String(item.revision))
    return amend('photos', '上传照片', 'POST', '', body)
  }
  function removePhoto(photo: Photo) {
    if (photosBlocked.value || !window.confirm('确认删除这张登记照片？此操作不修改历史巡检证据。')) return
    return amend('photos', '删除照片', 'DELETE', '/' + encodeURIComponent(photo.id))
  }

  return { record, dirty, pendingCard, blocked, cardsBlocked, photosBlocked, reset, start, readDetail, readCards,
    readPhotos, thumbnail, photoFailed, save, bind, unbind, replace, upload, removePhoto }
}
