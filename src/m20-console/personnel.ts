export interface Person {
  id: string
  name: string
  employeeNo: string | null
  organization: string
  department: string
  notes: string
  active: boolean
  revision: number
  createdAt: string
  updatedAt: string
}
export type PersonDraft = Pick<Person, 'name' | 'employeeNo' | 'organization' | 'department' | 'notes' | 'active'>
export interface Page { items: Person[]; total: number; page: number; size: number }
export interface Account { username: string; role: 'ADMIN' | 'REGISTRAR' | 'VIEWER'; active?: boolean }
export interface Card { id: string; epc: string; boundAt: string; unboundAt: string | null }
export interface Photo { id: string; createdAt: string; size: number }

export const emptyPerson = (): PersonDraft => ({
  name: '', employeeNo: '', organization: '', department: '', notes: '', active: true,
})

// Keep the editable fields separate from server identity, revision and metadata.
export function personFields(person: PersonDraft): PersonDraft {
  return {
    name: person.name, employeeNo: person.employeeNo ?? '', organization: person.organization,
    department: person.department, notes: person.notes, active: person.active,
  }
}
export function hasChanges(value: PersonDraft, baseline: PersonDraft) {
  const current = personFields(value), saved = personFields(baseline)
  return (Object.keys(saved) as (keyof PersonDraft)[]).some(key => saved[key] !== current[key])
}
// The service can normalize surrounding whitespace and empty employee numbers.
// An unrelated, well-formed response must never silently replace the submitted fields.
export function matchesSubmission(saved: PersonDraft, submitted: PersonDraft) {
  const actual = personFields(saved), expected = personFields(submitted)
  return (Object.keys(actual) as (keyof PersonDraft)[]).every(key => {
    const a = actual[key], b = expected[key]
    return typeof a === 'string' && typeof b === 'string' ? a.trim() === b.trim() : a === b
  })
}
export function afterSave(current: PersonDraft, submitted: PersonDraft, saved: PersonDraft): PersonDraft {
  const changes = personFields(current), snapshot = personFields(submitted)
  const result = personFields(saved)
  for (const key of Object.keys(result) as (keyof PersonDraft)[]) {
    if (changes[key] !== snapshot[key]) Object.assign(result, { [key]: changes[key] })
  }
  return result
}
export function leaveMessage(profile: boolean, card: boolean, action: string, uncertain = false) {
  const warning = uncertain ? '写入可能已生效，放弃本地输入不会撤销服务器操作。' : ''
  if (profile && card) return warning + `人员资料尚未保存，还有未绑定的卡号。确定放弃这两项并${action}吗？`
  if (profile) return warning + `人员资料尚未保存，确定放弃修改并${action}吗？`
  if (card) return warning + `还有未绑定的卡号，确定清空输入并${action}吗？`
  return uncertain ? warning + `确定${action}吗？` : ''
}
export function validId(id: unknown) {
  return typeof id === 'string' && id.trim() !== '' && !/[/?#]/.test(id) && id !== '.' && id !== '..'
}
export function isAccount(value: Account) {
  return typeof value?.username === 'string' && !!value.username.trim()
    && ['ADMIN', 'REGISTRAR', 'VIEWER'].includes(value.role)
    && (value.active === undefined || typeof value.active === 'boolean')
}
export function validPerson(value: Person, id?: string) {
  return validId(value?.id) && (!id || id === value.id)
    && typeof value.name === 'string' && !!value.name.trim()
    && (value.employeeNo === null || typeof value.employeeNo === 'string')
    && typeof value.organization === 'string' && typeof value.department === 'string'
    && typeof value.notes === 'string' && typeof value.active === 'boolean'
    && Number.isSafeInteger(value.revision) && value.revision >= 0
}
export function validPage(value: Page, page: number) {
  return value?.page === page && Number.isSafeInteger(value.size) && value.size > 0
    && Array.isArray(value.items) && Number.isSafeInteger(value.total) && value.total >= value.items.length
    && value.items.every(item => validId(item?.id) && typeof item.name === 'string' && typeof item.active === 'boolean')
}

export class PersonnelError extends Error {
  constructor(message: string, public status: number, public beforeWrite = false) { super(message) }
}
export const permissionDenied = (e: unknown) => e instanceof PersonnelError && e.status === 403
export const uncertainWrite = (e: unknown) => !(e instanceof PersonnelError)
  || (!e.beforeWrite && (e.status === 408 || e.status >= 500))

// One client per login session. Disposal also invalidates work awaiting a CSRF token.
type Csrf = { token: string; headerName: string }
export class PersonnelApi {
  private csrf: Csrf | null = null
  private controllers = new Set<AbortController>()
  private disposed = false

  constructor(private readonly unauthorized?: () => void) {}
  dispose() {
    this.disposed = true
    for (const controller of this.controllers) controller.abort()
    this.controllers.clear()
    this.csrf = null
  }

  private ensureActive(signal?: AbortSignal) {
    if (this.disposed || signal?.aborted) throw new DOMException('请求已取消', 'AbortError')
  }

  async request<T>(url: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
    this.ensureActive(signal)
    const headers: Record<string, string> = {}
    if (url.endsWith('/login')) this.csrf = null
    if (method !== 'GET') {
      if (!this.csrf) {
        try {
          const token = await this.request<Csrf>('/api/personnel-auth/csrf', 'GET', undefined, signal)
          this.ensureActive(signal)
          if (!token?.headerName || typeof token.headerName !== 'string' || !token.token || typeof token.token !== 'string') {
            throw new Error('无效的请求令牌')
          }
          this.csrf = token
        } catch (error) {
          throw new PersonnelError('无法获取请求令牌，操作未发送，请重试', error instanceof PersonnelError ? error.status : 0, true)
        }
      }
      headers[this.csrf.headerName] = this.csrf.token
    }
    const form = body instanceof FormData || body instanceof URLSearchParams
    if (body !== undefined && !form) headers['Content-Type'] = 'application/json'
    return this.send(url, { method, headers, body: body === undefined ? undefined : form ? body as BodyInit : JSON.stringify(body) },
      async response => {
        if (url.endsWith('/login') || url.endsWith('/logout')) this.csrf = null
        const content = await response.text()
        return content ? JSON.parse(content) as T : undefined as T
      }, signal)
  }

  async image(person: string, photo: string, signal?: AbortSignal) {
    const url = `/api/personnel/${encodeURIComponent(person)}/photos/${encodeURIComponent(photo)}?thumbnail=true`
    const blob = await this.send(url, {}, response => response.blob(), signal)
    this.ensureActive(signal)
    return URL.createObjectURL(blob)
  }

  private async send<T>(url: string, init: RequestInit, read: (response: Response) => Promise<T>, signal?: AbortSignal) {
    this.ensureActive(signal)
    const controller = new AbortController()
    const cancel = () => controller.abort()
    this.controllers.add(controller)
    signal?.addEventListener('abort', cancel)
    const timer = setTimeout(cancel, 15000)
    try {
      const response = await fetch(url, { ...init, credentials: 'same-origin', signal: controller.signal })
      this.ensureActive(controller.signal)
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) this.csrf = null
        if (response.status === 401) this.unauthorized?.()
        const value = await response.json().catch(() => null)
        const reason = value?.error || value?.message || value?.detail
        throw new PersonnelError(typeof reason === 'string' ? reason : `请求失败 ${response.status}`, response.status)
      }
      const result = await read(response)
      this.ensureActive(controller.signal)
      return result
    } finally {
      signal?.removeEventListener('abort', cancel)
      clearTimeout(timer)
      this.controllers.delete(controller)
    }
  }
}
