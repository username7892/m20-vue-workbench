export interface Person {id:string;name:string;employeeNo:string|null;organization:string;department:string;notes:string;active:boolean;revision:number;createdAt:string;updatedAt:string}
export type PersonDraft=Pick<Person,'name'|'employeeNo'|'organization'|'department'|'notes'|'active'>
export interface Page {items:Person[];total:number;page:number;size:number}
export interface Account {username:string;role:'ADMIN'|'REGISTRAR'|'VIEWER';active?:boolean}
export interface Card {id:string;epc:string;boundAt:string;unboundAt:string|null}
export interface Photo {id:string;createdAt:string;size:number}
export class PersonnelError extends Error {constructor(message:string,public status:number){super(message)}}
export class PersonnelApi {
  private csrf:{token:string;headerName:string}|null=null
  private controllers=new Set<AbortController>()
  dispose(){for(const c of this.controllers)c.abort();this.controllers.clear();this.csrf=null}
  async request<T>(url:string,method='GET',body?:unknown):Promise<T> {
    if(url.endsWith('/login'))this.csrf=null
    const headers:Record<string,string>={}
    if(method!=='GET'){
      if(!this.csrf)this.csrf=await this.request('/api/personnel-auth/csrf')
      headers[this.csrf!.headerName]=this.csrf!.token
    }
    const form=body instanceof FormData||body instanceof URLSearchParams
    if(body!==undefined&&!form)headers['Content-Type']='application/json'
    const c=new AbortController();this.controllers.add(c)
    const timer=setTimeout(()=>c.abort(),15000)
    try {
      const response=await fetch(url,{method,headers,credentials:'same-origin',signal:c.signal,body:body===undefined?undefined:form?body as BodyInit:JSON.stringify(body)})
      if(!response.ok){if(response.status===401||response.status===403)this.csrf=null;const value=await response.json().catch(()=>({}));throw new PersonnelError(value.error||value.message||value.detail||`请求失败 ${response.status}`,response.status)}
      if(url.endsWith('/login')||url.endsWith('/logout'))this.csrf=null
      const content=await response.text()
      return content?JSON.parse(content) as T:undefined as T
    }catch(error){if(error instanceof DOMException&&error.name==='AbortError')throw new Error('请求超时或已取消；写入结果请刷新核对，勿重复提交。');throw error}
    finally{clearTimeout(timer);this.controllers.delete(c)}
  }
  async image(person:string,photo:string){
    const c=new AbortController();this.controllers.add(c)
    const timer=setTimeout(()=>c.abort(),15000)
    try{const response=await fetch(`/api/personnel/${person}/photos/${photo}?thumbnail=true`,{credentials:'same-origin',signal:c.signal});if(!response.ok){if(response.status===401||response.status===403)this.csrf=null;throw new PersonnelError('照片读取失败',response.status)}return URL.createObjectURL(await response.blob())}
    finally{clearTimeout(timer);this.controllers.delete(c)}
  }
}
export const emptyPerson=():PersonDraft=>({name:'',employeeNo:'',organization:'',department:'',notes:'',active:true})
