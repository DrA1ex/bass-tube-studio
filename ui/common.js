import {formatNumber,getLanguage,t} from './i18n.js'
import {formatCoreMessage} from './core/src/messages.js'
import {limits} from './core/src/design.js'
export const $=s=>document.querySelector(s)
export const $$=s=>[...document.querySelectorAll(s)]
export const esc=x=>String(x??'').replace(/[&<>"']/g,i=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[i]))
export const num=(v,d=1,min=d)=>Number.isFinite(v)?formatNumber(v,{minimumFractionDigits:min,maximumFractionDigits:d}):'—'
export const signed=(v,d=1)=>Number.isFinite(v)?(v>=.5*10**-d?'+':'')+num(Math.abs(v)<.5*10**-d?0:v,d):'—'
export const hz=v=>t('units.hz',{value:num(v,2)})
export const mm=value=>t('units.mm',{value})
export const cents=value=>t('units.cents',{value})
export const errorMessage=e=>e.uiMessage?t(e.uiMessage.key,(typeof e.uiMessage.values==='function'?e.uiMessage.values():e.uiMessage.values)):formatCoreMessage(e.messageDetail??e.message)
export const icon=(name,size=18)=>`<svg width="${size}" height="${size}" class="icon" aria-hidden="true"><use href="icons.svg#${name}"/></svg>`
export function btn(act,glyph,text='',cl='',title='',extra=''){
 const label=esc(title||text)
 return `<button type="button" class="${cl} ${!text?'square':''}" data-do="${act}" aria-label="${label}" ${title?'title="'+label+'"':''} ${extra}>${glyph?icon(glyph):''}${text?'<span>'+esc(text)+'</span>':''}</button>`
}
export const sel=(key,value,list,attrs='')=>`<span class="select"><select data-key="${key}" ${attrs}>${Object.entries(list).map(([v,s])=>`<option value="${esc(v)}" ${String(value)===v?'selected':''}>${esc(s)}</option>`).join('')}</select>${icon('ChevronDown',15)}</span>`
export const seg=(key,v,list)=>`<div class="seg">${Object.entries(list).map(([k,[name,g]])=>btn(key+':'+k,g,name,k===v?'active':'','',`aria-pressed="${v===k}"`)).join('')}</div>`
export const row=(name,control,help='')=>`<label class="row"><span ${help?'title="'+esc(help)+'"':''}>${name}</span>${control}</label>`
export function number(key,v,range=[],step=.1,unit=t('units.mmLabel'),attrs=''){
 return `<span class="number"><input data-key="${key}" lang="${getLanguage()}" type="number" step="${step}" min="${range[0]??''}" max="${range[1]??''}" value="${esc(v)}" ${attrs}>${unit?'<small>'+unit+'</small>':''}</span>`
}
export function toggle(key,v,label){
 return `<label class="row toggle"><span>${label}</span><input type="checkbox" data-key="${key}" ${v?'checked':''}><i></i></label>`
}
export const range=(key,v,min,max,step=.01,attrs='')=>`<input type="range" min="${min}" max="${max}" step="${step}" data-key="${key}" value="${v}" style="--pct:${100*(v-min)/(max-min||1)}%" ${attrs}>`
export function table(head,rows){
 return `<div class="table"><table><thead><tr>${head.map(h=>'<th>'+h+'</th>').join('')}</tr></thead><tbody>${rows.map(r=>'<tr>'+r.map(s=>'<td>'+s+'</td>').join('')+'</tr>').join('')}</tbody></table></div>`
}
export function download(name,data,type='application/json'){
 const link=document.createElement('a')
 link.href=URL.createObjectURL(new Blob([data],{type}));link.download=name;link.click()
 setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}
let timer
export function toast(message,bad=false){
 const el=$('#toast')
 const target=$('#modal').open?$('#modal'):document.body
 if(el.parentElement!==target)target.append(el)
 el.textContent=message;el.className=bad?'show bad':'show'
 clearTimeout(timer);timer=setTimeout(()=>el.className='',bad?6500:3000)
}
export function dialog(title,content,cl=''){
 const el=$('#modal')
 if($('#modal #toast'))document.body.append($('#toast'))
 el.className=cl
 el.innerHTML=`<div class="dhead"><h2>${esc(title)}</h2>${btn('close','X','','ghost',t('shared.close'))}</div><div class="dbody">${content}</div>`
 if(!el.open)el.showModal()
 el.scrollTop=0
}
export function close(){if($('#modal #toast'))document.body.append($('#toast'));$('#modal').close()}
export function askFile(accept,callback){
 const input=$('#file');input.value='';input.accept=accept
 input.onchange=async()=>{if(input.files[0])try{await callback(input.files[0])}catch(e){toast(errorMessage(e),true)}}
 input.click()
}
const tasks=new Map()
export function cancel(...names){
 for(const name of names)tasks.get(name)?.()
}
export function work(slot,request,file='task',progress=()=>{}){
 cancel(slot)
 const src=file==='task'?'./task.js':'./core/src/'+file+'.js'
 const w=new Worker(new URL(src,import.meta.url),{type:'module'})
 return new Promise((resolve,reject)=>{
  const finish=()=>{w.terminate();tasks.delete(slot)}
  tasks.set(slot,()=>{finish();reject(new DOMException(t('shared.cancelled'),'AbortError'))})
  w.onmessage=({data})=>{
   if(data.phase==='preview'||data.phase?.endsWith('-progress')){progress(data);return}
   finish()
   if(data.error)reject(Object.assign(new Error(data.error),data))
   else resolve(data)
  }
  w.onerror=e=>{finish();reject(Error(e.message||t('shared.workerFailed')))}
  w.postMessage({...request,language:getLanguage()})
 })
}
export function report(e){if(e.name!=='AbortError')toast(errorMessage(e),true)}

// Z is the user's preferred printer envelope. Keep it in the v1 project,
// even if a fixed layout needs a taller calculation envelope in the core.
export async function plan(slot,params){
 const request=p=>work(slot,{params:p,planOnly:true},'worker')
 try{return await request(params)}
 catch(e){
  if(e.name==='AbortError'||!(params.height<limits.height[1]))throw e
  try{return await request({...params,height:limits.height[1]})}
  catch(second){
   if(second.name==='AbortError')throw second
   const need=second.layoutDiagnostic?.height?.requiredHeight
   if(need>limits.height[1]){
    second.uiMessage={key:'shared.heightLimit',values:()=>({need:mm(num(Math.ceil(need*10)/10)),limit:mm(limits.height[1])})}
    second.message=errorMessage(second)
    throw second
   }
   if(slot==='layoutPlan'||e.layoutDiagnostic?.height)throw second
   throw e
  }
 }
}
export function heightInfo(d,p){
 if(!d)return null
 const top=v=>v.inlet+Math.max(p.headReserve,v.p.whistle?.top||0)
 const need=Math.max(top(d),d.drone?.inlet?p.headReserve+d.drone.inlet:0)
 const over=need>p.height+.00001
 const needed=mm(num(Math.ceil(need*10)/10))
 const text=t('shared.heightStatus',{need:num(Math.ceil(need*10)/10),height:mm(num(p.height,0))})
 const detail=t('shared.heightDetail',{need:needed,height:mm(num(p.height))})
 return {need,over,text,detail}
}
