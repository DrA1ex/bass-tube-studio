import {t,getLanguage,plural,formatList} from './i18n.js'
import {design,limits,straightDimensions,noteName} from './core/src/design.js'
import {replanFoldHeight} from './core/src/ergonomics.js'
import {playableNotes} from './core/src/playback.js'
import {holeDirection,planHoles,tuningError,tuningTolerance} from './core/src/holes.js'
import {$,btn,sel,esc,num,number,signed,work,cancel,toast,plan,heightInfo,mm,hz,cents as centsText,errorMessage} from './common.js'

const clamp=(x,min,max)=>Math.min(max,Math.max(min,x))
const pin=({column,z,angle,diameter})=>({column,z,angle,diameter})
const copy=d=>({extended:!!d.p.autoFitFolds,holes:d.holes.map(pin),offsets:[...d.foldOffsets],tube:{outer:d.p.outer,wall:d.p.wall}})

// One warm worker per open editor. Keep at most one waiting position so a
// long drag never creates a backlog. Only the matching revision may paint.
function livePlanner(){
 let worker,current,next
 function launch(){
  if(worker)return
  worker=new Worker(new URL('./task.js',import.meta.url),{type:'module'})
  worker.onmessage=({data})=>{
   const job=current
   current=null
   if(data.error)job.reject(Object.assign(new Error(data.error),data))
   else job.resolve(data)
   pump()
  }
  worker.onerror=e=>close(Error(e.message||t('sketch.autofitError')))
 }
 function pump(){
  if(current||!next)return
  launch()
  current=next;next=null
  worker.postMessage({...current.data,language:getLanguage()})
 }
 const cancelled=()=>new DOMException(t('sketch.positionChanged'),'AbortError')
 function submit(data){
  next?.reject(cancelled())
  return new Promise((resolve,reject)=>{
   next={data,resolve,reject}
   pump()
  })
 }
 function close(error=cancelled()){
  worker?.terminate();worker=null
  current?.reject(error);next?.reject(error)
  current=next=null
 }
 return {launch,submit,close}
}

export function createSketch(state,scene,{onDraft,commit}){
 const host=$('#sketch'),planner=livePlanner()
 let gestureId=0
 const resize=new ResizeObserver(([entry])=>{
  const area=entry.target
  if(base&&!drag&&(layout?.width!==area.clientWidth||layout?.height!==area.clientHeight))graph()
 })
 let origin,operation='',message=''
 let base,draft,selection,layout,drag,board,history=[],redo=[],candidate,stamp=0,timer,pending=false,invalid='',fitting=false,limit=false
 const locked=(i,k)=>!state.p.placementResolved&&state.p.holeOverrides[i]?.[k]!=null
 const canFold=()=>!base.drone&&!base.p.symmetric&&base.upperZ.length>0
 let unpinned=null,linked=true,quick=null,tuning=false,comparison=''
 function dims(){
  if(candidate)return candidate.design
  if(base.drone)return base
  if(draft.tube.outer===base.p.outer&&draft.tube.wall===base.p.wall&&!base.slider)return straightDimensions(base,draft.offsets)
  try{return bare().d}catch{return base}
 }
 const dirty=()=>!!state.sketch
 function stop(){
  ++stamp;clearTimeout(timer);cancel('layoutPlan','layoutMesh','layoutTune')
  pending=fitting=tuning=false
 }
 function finish(restore=true){
  stop();planner.close()
  scene?.guides(null)
  if(dirty()&&restore&&state.m)scene?.set(state.d,state.m)
  resize.disconnect()
  unpinned=quick=null;comparison='';host.hidden=true
  host.replaceChildren()
  $('#view').classList.remove('split','draft3d','draftStale')
  origin=base=draft=drag=candidate=layout=null;message=''
  if(dirty())onDraft(false)
 }
 function init(){
  if(state.view!=='layout'||state.page!=='design'||!state.m||state.dirty){if(base)finish();return}
  if(origin===state.d)return
  stop()
  origin=base=state.d;message='';draft=copy(base);candidate=drag=quick=null;invalid=comparison='';limit=false;history=[];redo=[]
  selection={kind:base.holes.length?'hole':'tube',i:0}
  host.hidden=false;$('#view').classList.add('split')
  mount()
  if(base.holes.length){
   planner.launch()
   if(layout)$('.skScroll').scrollLeft=Math.max(0,layout.x(draft.holes[0].column)-$('.skScroll').clientWidth*.7)
  }
 }
 function mount(){
  host.innerHTML=`<div class="skHead"><b>${t('sketch.heading')}</b><div class="skCount" title="${t('sketch.countHelp')}">
    ${btn('sk:less','Minus','','ghost',t('sketch.removeTubes'))}<strong></strong>${btn('sk:more','Plus','','ghost',t('sketch.addTubes'))}
   </div><div>${base.holes.length?sel('skNote',0,Object.fromEntries(base.holes.map((_,i)=>[i,base.fingerings[i+1].note])),`aria-label="${t('sketch.selectHole')}"`):''}${btn('sk:tube','Scaling',t('sketch.tubes'),'tubeButton',t('sketch.tubeDimensions'))}${btn('sk:undo','Undo2','','ghost',t('sketch.undo'))}${btn('sk:redo','Redo2','','ghost',t('sketch.redo'))}${btn('sk:toggle','Eye','','ghost toggle3d',t('sketch.show3d'))}</div></div>
  ${base.holes.length?`<div class="skModes">
   <div role="group" aria-label="${t('sketch.movement')}">
    ${btn('sk:linked','Music2',t('sketch.keepTuning'),'',t('sketch.keepTuningHelp'))}
    ${btn('sk:single','CircleDot',t('sketch.free'),'',t('sketch.freeHelp'))}
   </div>
   ${base.holes.length>=2?btn('sk:pair','PanelsLeftRight',Math.ceil(base.holes.length/2)+' + '+Math.floor(base.holes.length/2),'pairNotes',t('sketch.pairHelp')):''}
   <output class="skPitch" title="${t('sketch.pitchHelp')}"></output>
  </div>`:''}
  <div class="skScroll"><svg id="plan2d" aria-label="${t('sketch.diagramLabel')}" role="group"></svg></div>
  <div class="skInspector"></div><div class="skNote" role="status" aria-live="polite" aria-atomic="true"></div>
  <div class="skActions">${btn('sk:reset','RotateCcw','','ghost',t('sketch.reset'))}${base.holes.length?`
  ${btn('sk:fit','WandSparkles',t('sketch.fit'),'outline',t('sketch.fitHelp'))}
  ${btn('sk:tune','Target',t('sketch.tune'),'outline',t('sketch.tuneHelp'))}`:''}${btn('sk:apply','Check',t('sketch.apply'),'primary')}</div>`
  board=$('#plan2d')
  resize.disconnect();resize.observe($('.skScroll'))
  board.onpointerdown=down;board.onpointermove=move;board.onpointerup=up
  board.onpointercancel=board.onlostpointercapture=abort
  board.onkeydown=key
  render()
 }
 function refreshLocale(){
  if(!base)return
  const scroll=$('.skScroll').scrollLeft
  mount()
  $('.skScroll').scrollLeft=scroll
 }
 function render(){
  if(!base)return
  graph();inspector();status()
 }
 function graph(){
  const area=$('.skScroll')
  if(!area||!area.clientWidth||!area.clientHeight)return
  const focus=board.contains(document.activeElement)?which(document.activeElement):null
  const minStep=area.clientWidth<342&&base.n<=7?31:41
  const w=Math.max(area.clientWidth,base.n*minStep+54),h=Math.max(135,area.clientHeight-2)
  const step=Math.min(68,(w-54)/base.n)
  const left=34+(w-54-step*base.n)/2
  const x=c=>left+(c-.5)*step
  const d=drag?.kind==='hole'&&drag.display||dims()
  const shown=drag?.display?.holes||draft.holes
  // Reserve room in pixels for the bend and handle, even for an invalid
  // draft. Only the gesture's millimetres per pixel stay fixed during a drag.
  const extent=Math.max(d.inlet,...d.upperZ,...shown.map(h=>h.z),1)
  const ceiling=Math.max(extent+8,Math.min(base.inlet*1.25,state.p.height-state.p.headReserve),drag?.ceiling||0)
  const fit=Math.min((h-51)/ceiling,(h-67)/Math.max(1,...d.upperZ))
  // While moving a note, zoom out if needed, but do not pump the scale
  // up and down when two nearby solutions have different heights.
  const adaptive=drag?.kind==='hole'&&drag.display
  const scale=adaptive?Math.min(fit,drag.fitScale):fit,y=z=>h-29-z*scale
  if(adaptive){drag.fitScale=scale;drag.ceiling=ceiling}
  layout={x,step,y,scale,left,ceiling,width:area.clientWidth,height:area.clientHeight}
  board.setAttribute('width',w);board.setAttribute('height',h)
  const end=c=>c===1?d.inlet:d.upperZ[Math.floor((c-2)/2)]
  const low=c=>c===base.n?0:d.bottom
  const thickness=Math.min(step*.63,Math.max(12,draft.tube.outer*scale))
  let grid='',path='',knobs='',pins='',pipes='',chosen=''
  const tick=[5,10,20,25,50,100,200].find(t=>t*scale>=27)||200
  for(let z=0;z<=ceiling;z+=tick)grid+=`<path d="M32 ${y(z)}H${w-10}" stroke="#dce4ef" stroke-dasharray="3 4"/><text x="25" y="${y(z)+4}" text-anchor="end">${z}</text>`
  for(let c=1;c<=base.n;c++){
   const xx=x(c),up=c%2===0,yy=y(up?end(c):low(c))
   if(c===1)path='M'+xx+' '+y(end(c))
   path+=' V'+yy
   grid+=`<text x="${xx}" y="${h-7}" text-anchor="middle">${c}</text>`
   const height=end(c)-low(c)
   pipes+=`<path data-pipe="${c}" stroke="transparent" stroke-width="${thickness+7}" d="M${xx} ${y(low(c))}V${y(end(c))}" style="cursor:pointer">${drag?'':`<title>${t('sketch.tubeTitle',{number:c,height:mm(num(height))})}</title>`}</path>`
   if(c===base.n)break
   const rise=Math.min(20,Math.max(9,base.p.R*scale)),top=yy+(up?-1:1)*rise
   path+=` C${xx} ${yy+(top-yy)*1.333} ${x(c+1)} ${yy+(top-yy)*1.333} ${x(c+1)} ${yy}`
   if(!up||!canFold())continue
   const i=c/2-1,active=selection.kind==='fold'&&selection.i===i
   const heightLabel=selection.kind!=='hole'?`<text class="foldHeight" y="${Math.max(-13,10-top)}" text-anchor="middle">${num(d.upperZ[i])}</text>`:''
   knobs+=`<g transform="translate(${xx+step/2} ${top})" class="handle fold ${active?'chosen':''}" tabindex="0" role="button" aria-label="${t('sketch.bendLabel',{number:i+1,height:mm(num(d.upperZ[i]))})}" data-fold="${i}" data-z="${d.upperZ[i]}">${drag?'':`<title>${t('sketch.bendTitle',{number:i+1,height:mm(num(d.upperZ[i]))})}</title>`}${heightLabel}<rect x="-18" y="-15" width="36" height="30" fill="transparent"/><rect x="-14" y="-8" width="28" height="16" rx="6"/><path d="M-6 -2H6 M-6 2H6"/></g>`
  }
  shown.forEach((v,i)=>{
   const active=selection.kind==='hole'&&selection.i===i
   const c=v.column,z=v.z
   const out=z>end(c)||z<low(c)
   const marker=`<g transform="translate(${x(c)} ${y(z)})" class="handle pin ${active?'chosen':''} ${out?'outside':''}" tabindex="0" role="button" data-hole="${i}" data-z="${z}" data-column="${c}" aria-label="${t('sketch.holeLabel',{number:i+1,note:esc(base.fingerings[i+1].note),tube:c,height:mm(num(z))})}"><circle r="18" fill="transparent"/><circle r="${clamp(v.diameter*scale*.5+6,base.fingerings[i+1].note.length>2?12:10,16)}"/><text text-anchor="middle" y="3.5">${esc(base.fingerings[i+1].note)}</text></g>`
   if(active)chosen=marker;else pins+=marker
  })
  board.innerHTML=`<text x="9" y="12">${t('units.mmLabel')}</text>${grid}<g stroke-linecap="butt" fill="none"><path d="${path}" stroke="#a9bbd5" stroke-width="${thickness+2}"/><path d="${path}" stroke="#e1eaf8" stroke-width="${thickness}"/><path d="${path}" stroke="#afc1dd" stroke-dasharray="3 3"/></g>${pipes}${pins}${chosen}${knobs}`
  if(focus)board.querySelector('[data-'+focus.kind+'="'+focus.i+'"]')?.focus({preventScroll:true})
 }
 function inspector(){
  const {kind,i}=selection,el=$('.skInspector')
  const field=(k,name,v,bounds,step,unit,lock=false)=>`<label>${name}${number('sk.'+k,+v.toFixed(3),bounds,step,unit,lock?`disabled title="${t('sketch.manualLock')}"`:'')}</label>`
  const picker=host.querySelector('[data-key="skNote"]')
  if(picker){
   if(!picker.querySelector('[value=""]'))picker.insertAdjacentHTML('beforeend','<option value="" disabled>'+t('sketch.note')+'</option>')
   picker.value=kind==='hole'?String(i):''
  }
  $('.tubeButton').classList.toggle('active',kind==='tube')
  if(kind==='tube'){
   el.innerHTML=field('outer',t('sketch.outer'),draft.tube.outer,limits.outer,.1,t('units.mmLabel'))+
    field('wall',t('sketch.wall'),draft.tube.wall,limits.wall,.1,t('units.mmLabel'))+
    (canFold()&&i>0?field('height',t('sketch.bendNumber',{number:i}),dims().upperZ[i-1],[0,400],.1,t('units.mmLabel')):`<small>${t('sketch.sharedDimensions')}</small>`)
  }else if(kind==='hole'){
   const v=drag?.display?.holes[i]||draft.holes[i]
   el.innerHTML=field('column',t('sketch.tube'),v.column,[1,base.n],1,'',locked(i,'column'))+
    field('z',t('sketch.height'),v.z,[0,400],.1,t('units.mmLabel'),locked(i,'z'))+field('angle',t('sketch.angle'),v.angle,[0,359.99],1,'°',locked(i,'angle'))+
    field('diameter',t('sketch.diameter'),v.diameter,limits.holeDiameter,.1,t('units.mmLabel'),locked(i,'diameter'))
  }else if(canFold()){
   el.innerHTML=field('height',t('sketch.bendAxis',{number:i+1}),dims().upperZ[i],[0,400],.1,t('units.mmLabel'))+
    `<small>${t('sketch.bendPairHelp')}</small>`
  }else el.innerHTML=`<small>${t('sketch.noBends')}</small>`
 }
 function reading(){
  return candidate?.design||(!dirty()?base:quick)
 }
 function draftDock(){
  const dock=$('#dock')
  let el=dock.querySelector('.draftDock')
  if(!el){
   el=document.createElement('div')
   el.className='draftDock'
   dock.append(el)
  }
  const d=reading()
  const notes=d?.fingerings?.length?d.fingerings:d?playableNotes(d):state.notes
  const peak=d&&notes.length?tuningError(d):null
  const offsets=(d?.fingerings||[]).slice(1).map(f=>f.cents)
  // The maximum error of a pairwise interval is the span of signed
  // deviations. The closed tonic stays fixed and is excluded here.
  const intervals=offsets.length<2?'':`<small class="intervalError" title="${t('sketch.intervalTooltip')}">${t('sketch.intervalError',{error:centsText(num(Math.max(...offsets)-Math.min(...offsets),2))})}</small>`
  const z=d&&heightInfo(d,state.p)
  const head=peak==null?(invalid?t('sketch.noResult'):t('sketch.checking')):t('sketch.pitchError',{error:centsText(num(peak,2)),tolerance:centsText('±'+tuningTolerance)})
  const selected=selection.kind==='hole'?selection.i+1:-1
  const old=el.querySelector('.notes')?.scrollLeft||0
  el.innerHTML=`<div class="skHead"><b>${t('sketch.draftTuning')}</b><small>${head}</small>${intervals}</div>
   <div class="notes">${notes.map((n,i)=>{
    const cents=d?n.cents:null
    const err=Number.isFinite(cents)
    const hole=d?.holes[i-1]
    const diameter=hole?`<i class="pitchDiameter" title="${t('sketch.holeDiameter')}">Ø ${num(hole.diameter,2)}</i>`:''
    const title=err?esc(t('sketch.notePitch',{note:n.note,target:hz(n.target),actual:hz(n.frequency)})):''
    return `<div class="previewPitch ${err&&Math.abs(cents)>tuningTolerance?'drift':''} ${selected===i?'focusPitch':''}" title="${title}">
     <b>${esc(n.note)}${err&&Math.abs(cents)>=50?'<em> → '+esc(noteName(n.frequency,state.p.a4).note)+'</em>':''}</b><span>${err?centsText(signed(cents,2)):'—'}</span><small>${d?hz(n.frequency):'—'}${diameter}</small>
     ${err?`<i class="centScale" style="--pitch:${clamp(50+cents*2,2,98)}%"></i>`:''}</div>`
   }).join('')}</div>
   <small class="skDimensions">${d?`<span class="${z.over?'overZ':''}" title="${z.detail}">${z.over?'⚠ ':''}${z.text}</span>${d.holes.length?' · '+t('sketch.span',{span:mm(num(d.handSpan))}):''} · ${t('sketch.bodyHeight',{height:mm(num(d.inlet))})}`:t('sketch.applyForPlayback')}</small>`
  const track=el.querySelector('.notes')
  track.scrollLeft=old
  const active=track.querySelector('.focusPitch')
  if(active&&drag){
   const r=active.getBoundingClientRect(),bounds=track.getBoundingClientRect()
   if(r.left<bounds.left)track.scrollLeft+=r.left-bounds.left
   if(r.right>bounds.right)track.scrollLeft+=r.right-bounds.right
  }
 }
 function modeStatus(d){
  if(!base.holes.length)return
  const grouped=linked&&!drag?.fine
  for(const key of ['linked','single']){
   const b=host.querySelector('[data-do="sk:'+key+'"]'),yes=(key==='linked')===grouped
   b.classList.toggle('active',yes);b.setAttribute('aria-pressed',String(yes))
  }
  const pitch=$('.skPitch'),f=selection.kind==='hole'?d?.fingerings[selection.i+1]:null
  const cents=f?.cents??(d?tuningError(d):null)
  pitch.textContent=(f?f.note:t('sketch.max'))+'  '+(cents==null?'—':centsText(f?signed(cents,2):num(cents,2)))
  pitch.classList.toggle('drift',cents!=null&&Math.abs(cents)>tuningTolerance)
  pitch.classList.toggle('idle',cents==null)
  pitch.title=drag?'':f?t('sketch.targetPitch',{target:hz(f.target),actual:hz(f.frequency)}):t('sketch.worstError')
 }
 function status(){
  if(!base)return
  const note=$('.skNote'),d=reading(),error=d?tuningError(d):0
  modeStatus(d)
  const toggle=host.querySelector('.toggle3d')
  const visible=$('#view').classList.contains('draft3d')
  toggle.title=t(visible?'sketch.backToLayout':'sketch.show3d')
  toggle.setAttribute('aria-label',toggle.title)
  toggle.classList.toggle('active',visible)
  const count=host.querySelector('.skCount strong')
  count.textContent=t('sketch.tubeCount.'+plural(base.n),{count:base.n})
  const touch=matchMedia('(pointer:coarse)').matches
  let msg=linked?t('sketch.guidanceLinked'):t('sketch.guidanceFree')
  msg+=touch?' '+t('sketch.release'):' '+t('sketch.shift')
  if(drag?.fine)msg=t('sketch.fineMovement')
  if(selection.kind!=='hole'){
   msg=base.drone?t('sketch.droneBends'):base.p.symmetric?t('sketch.disableSymmetry'):canFold()?t('sketch.adjustBends'):t('sketch.selectTubeOrHole')
   if(limit)msg=t('sketch.heightLimit')
  }
  if(dirty())draftDock()
  const auto=drag?.moved&&linked&&!drag.fine&&base.holes.length
  const finding=auto&&!drag.solution&&!drag.problem
  const busy=tuning||fitting||finding
  const matched=!!drag?.solution
  const updating=pending&&!busy&&!drag&&!invalid&&!message
  if(tuning)msg=operation==='count'?t('sketch.recalculating'):operation==='pair'?t('sketch.pairing'):t('sketch.autofittingBends')
  else if(message)msg=errorMessage(message)
  else if(invalid)msg=errorMessage(invalid)
  else if(fitting)msg=t('sketch.fittingBends')
  else if(matched)msg=t('sketch.matchedHelp')
  else if(drag?.problem)msg=errorMessage(drag.problem)
  else if(finding)msg=drag.kind==='hole'
   ?t('sketch.fittingNote',{note:base.fingerings[drag.i+1].note,tube:draft.holes[drag.i].column})
   :t('sketch.fittingHoles')
  else if(updating)msg=d?t('sketch.updatingModel'):t('sketch.checkingDraft')
  else if(pending&&!d)msg=t('sketch.checkingDraft')
  else if(comparison)msg=comparison()
  else if(dirty()&&d&&error>tuningTolerance&&!drag)msg=t('sketch.tuneToCorrect',{error:centsText(num(error,2))})
  const z=d&&heightInfo(d,state.p)
  if(z?.over&&!dirty()&&!message&&!tuning)msg=z.detail+' '+t('sketch.canContinue')
  if(!pending&&selection.kind==='hole'&&Object.keys(state.p.holeOverrides[selection.i]||{}).length&&!state.p.placementResolved)msg+=' '+t('sketch.fieldsLocked')
  if(note.textContent!==msg)note.textContent=msg
  note.title=drag?'':msg
  const feedback=busy?'searching':matched?'matched':updating?'updating':invalid||message||drag?.problem?'problem':error>tuningTolerance||z?.over?'caution':''
  const cls='skNote '+feedback
  if(note.className!==cls)note.className=cls
  board.setAttribute('aria-busy',String(!!busy))
  for(const [k,v] of Object.entries({undo:history.length,redo:redo.length,reset:dirty(),fit:!fitting&&!tuning,pair:!tuning&&!fitting&&base.n>1,less:!tuning&&!fitting&&base.n>1,more:!tuning&&!fitting&&base.n<37,tune:!tuning&&!fitting&&!drag,apply:candidate&&!pending&&!invalid})){
   const button=host.querySelector('[data-do="sk:'+k+'"]')
   if(button)button.disabled=!v
  }
  const tag=$('#viewTop .status')
  if(tag&&dirty()){
   tag.className='status '+(busy||updating?'busy solving':invalid||drag?.problem?'invalid':matched?'matched':'busy')
   const text=busy?(fitting?t('sketch.fitting'):t('sketch.autofitting')):invalid?t('sketch.preview'):matched?t('sketch.matched'):updating?t('sketch.updating'):t('sketch.draft')
   if(tag.textContent!==text)tag.innerHTML='<i></i>'+text
   tag.title=text
  }
 }
 function before(){
  if(!dirty())onDraft(true)
  history.push(snapshot());if(history.length>60)history.shift()
  redo=[];limit=false;comparison=message=''
 }
 function raw(fit){
  const hasLocks=!state.p.placementResolved&&state.p.holeOverrides.some(o=>Object.keys(o).length)
  const p={...state.p,...draft.tube,foldOffsets:draft.offsets.slice(),autoFitFolds:canFold()&&(fit||(!hasLocks&&draft.extended)),placementResolved:!fit&&!hasLocks,resolvedCount:base.n,
   holeOverrides:draft.holes.map((v,i)=>{
    const pin={...v}
    if(fit&&!locked(i,'diameter'))delete pin.diameter
    return pin
   })}
  if(base.n!==origin.n){p.count=base.n;p.countFromFold=false}
  else if(!p.placementResolved){p.count=base.n;p.countFromFold=!state.p.count||state.p.countFromFold}
  return p
 }
 // A pinned fundamental-only plan gives a readout while the pointer is
 // moving. Only a separate, validated full plan + mesh can become a project.
 function previewGeometry(){
  if(!base.holes.length)return null
  let g
  if(base.drone){
   g=candidate?.design||base
   if(g.p.outer!==draft.tube.outer||g.p.wall!==draft.tube.wall)return null
  }else{
   try{g=bare().d}catch{return null}
  }
  const {scale,holeCount,customSteps}=base.p
  return {...g,note:base.note,p:{...g.p,scale,holeCount,customSteps,autoFitFolds:canFold(),holeOverrides:draft.holes}}
 }
 function pitchPreview(){
  const g=previewGeometry()
  if(!g)return null
  try{return {...g,...planHoles(g,{fullModes:false})}}catch{return null}
 }
 function snapshot(){return {base,draft:structuredClone(draft)}}
 function restore(item){
  base=item.base;draft=item.draft;candidate=quick=unpinned=null
  if(selection.kind==='fold'&&selection.i>=base.upperZ.length||selection.kind==='tube'&&selection.i>base.upperZ.length)selection={kind:'tube',i:0}
 }
 function reveal(i){
  const area=$('.skScroll')
  if(!layout||!area||!draft.holes[i])return
  const x=layout.x(draft.holes[i].column)
  if(x-20<area.scrollLeft||x+20>area.scrollLeft+area.clientWidth)area.scrollLeft=x-area.clientWidth*.6
 }
 // Start immediately and hand the very same promise to pointerup, even
 // when the user releases the note before the calculation completes.
 async function suggest(){
  const id=stamp,index=drag.i,kind=drag.kind==='hole'?'move':'fold'
  const data={job:'arrange',raw:state.p,base,draft:structuredClone(draft),kind,index,batch:gestureId}
  try{
   drag.query=planner.submit(data)
   const answer=await drag.query
   if(!drag||id!==stamp)return
   drag.display=drag.solution=quick=answer.design
   scene?.guides({holes:quick.holes,d:quick,index:kind==='move'?index:-1})
   graph();inspector();status()
  }catch(e){
   if(!drag||id!==stamp||e.name==='AbortError')return
   drag.problem=e;status()
  }
 }
 function runEdit(kind,i,preview){
  if(linked&&base.holes.length&&(kind==='move'||kind==='fold'))return solve(kind,i,null,preview)
  schedule(false,0)
 }
 async function solve(kind,index=null,count,preview){
  const gesture=kind==='move'||kind==='fold'
  const valid=gesture?null:reading(),requested=structuredClone(draft)
  const isCount=kind==='count',resumePlan=!gesture&&pending&&!candidate&&dirty()
  stop()
  const id=stamp
  pending=tuning=true;comparison=message=''
  operation=kind
  if(gesture){
   candidate=null;if(!preview)quick=pitchPreview()
   invalid='';$('#view').classList.add('draftStale')
   if(kind==='move'&&selection.kind==='hole')reveal(index)
  }
  status()
  try{
   const result=await (preview||work('layoutTune',{job:'arrange',raw:state.p,base,draft:requested,valid,kind,index,count}))
   if(id!==stamp)return
   if(result.unchanged){
    comparison=()=>t('sketch.alreadyInTolerance',{tolerance:centsText('±'+tuningTolerance)})
    if(resumePlan)schedule(false,0)
    return
   }
   const d=result.design
   if(!d)throw Object.assign(new Error(t('sketch.layoutNotFound')),{uiMessage:{key:'sketch.layoutNotFound'}})
   if(!gesture)before()
   const changed=d.holes.filter((h,i)=>Math.abs(h.diameter-requested.holes[i].diameter)>.005).length
   const cols=d.holes.filter((h,i)=>h.column!==requested.holes[i].column).length
   const summary=[]
   if(kind==='pair')summary.push(()=>t('sketch.tubesUsed',{tubes:formatList([...new Set(d.holes.map(h=>h.column))].map(String))}))
   else if(kind==='move'){
    const h=d.holes[index]
    const delta=Math.abs(h.z-requested.holes[index].z)
    summary.push(()=>t('sketch.selectedHeight',{note:d.fingerings[index+1].note,tube:h.column,height:t(delta>.2?'sketch.fittedZ':'sketch.fixedZ',{height:mm(num(h.z))})}))
   }else if(isCount)summary.push(()=>t('sketch.straightCount',{count:d.n}))
   else if(kind==='tune'&&valid){
    const peak=q=>Math.max(...q.fingerings.slice(1).map(f=>Math.abs(f.cents)))
    summary.push(()=>t('sketch.pitchImprovement',{before:centsText(num(peak(valid),2)),after:centsText(num(peak(d),2))}))
   }else summary.push(()=>t('sketch.inTolerance'))
   if(cols&&kind!=='pair'&&!isCount)summary.push(()=>t('sketch.movedHoles',{count:cols}))
   if(changed)summary.push(()=>t('sketch.changedDiameters',{count:changed,total:d.holes.length}))
   if(!isCount&&requested.offsets.some((v,i)=>Math.abs(v-d.foldOffsets[i])>.01))summary.push(()=>t('sketch.bendsAdjusted'))
   comparison=()=>summary.map(format=>format()).join(' · ')
   base=d;draft=copy(d);candidate=quick=unpinned=null
   if(isCount)selection={kind:d.holes.length?'hole':'tube',i:0}
   graph();inspector()
   reveal(selection.kind==='hole'?selection.i:0)
   schedule(false,0,d)
  }catch(e){
   if(id!==stamp||e.name==='AbortError')return
   if(gesture&&history.length){
    // Leave the previous usable layout in place if the requested tube
    // cannot carry this note. Free mode remains available for sketches.
    const prev=history.pop()
    if(!history.length&&prev.base===state.d){
     const sel=selection
     finish();init();selection=sel;render()
    }else{
     restore(prev);graph();inspector();schedule(false,0)
    }
   }
   if(resumePlan)schedule(false,0)
   message=e
   status()
  }finally{if(id===stamp){pending=tuning=false;status()}}
 }
 function schedule(fit=false,delay=90,verified=null){
  stop();pending=true;invalid='';quick=fit?null:verified||pitchPreview();candidate=null;fitting=fit
  const seq=stamp
  scene?.guides({holes:draft.holes,d:base,index:selection.kind==='hole'?selection.i:-1})
  $('#view').classList.add('draftStale')
  status()
  timer=setTimeout(async()=>{
   try{
    let params=raw(fit)
    let {design:d}=await plan('layoutPlan',params)
    if(stamp!==seq)return
    if(fit){
     draft=copy(d)
     params=raw(false)
     d=(await plan('layoutPlan',params)).design
     if(stamp!==seq)return
     graph();inspector()
    }
    if(!fit&&!drag&&d.foldOffsets.some((v,i)=>Math.abs(v-draft.offsets[i])>.001)){
     draft=copy(d);graph();inspector()
    }
    quick=d;status()
    const step=Math.min(.85,d.p.wall/1.1)
    const m=await work('layoutMesh',{design:d,step,includeHead:true},'worker')
    if(stamp!==seq)return
    candidate={params,design:d}
    if(!drag)graph()
    scene?.guides(null);scene?.set(d,m)
    $('#view').classList.remove('draftStale')
   }catch(e){
    if(stamp!==seq||e.name==='AbortError')return
    invalid=e;quick=null
    pending=false;graph();status()
    // A conflicting hole can coexist with a valid body. Show the real bore
    // without drilled openings and overlay the requested pin locations.
    if(!base.drone&&draft.holes.length){
     try{
      const {d}=bare()
      const m=await work('layoutMesh',{design:d,step:Math.min(.9,d.p.wall/1.1),includeHead:true},'worker')
      if(stamp===seq){
       scene?.set(d,m)
       scene?.guides({holes:draft.holes,d:{...d,fingerings:base.fingerings},index:selection.kind==='hole'?selection.i:-1})
      }
     }catch{}
    }
   }
   finally{if(seq===stamp){pending=fitting=tuning=false;status()}}
  },delay)
 }
 function updateHole(i,patch){
  const p=draft.holes[i]
  for(const k of Object.keys(patch))if(locked(i,k))delete patch[k]
  if(patch.column&&patch.column!==p.column&&!locked(i,'angle')){
   const radial=holeDirection(base,base.segments[(patch.column-1)*2],p.diameter)
   if(radial)p.angle=radial.angle
  }
  Object.assign(p,patch)
 }
 // Ask the core for the height with no active holes. Keep all hole pins in the
 // working copy so a temporary collision never prevents a second gesture.
 function bare(){
  const key=JSON.stringify([draft.tube,draft.offsets])
  if(unpinned?.key===key)return unpinned
  const p={...state.p,...draft.tube,count:base.n,autoFitFolds:false,placementResolved:false,resolvedCount:0,foldOffsets:draft.offsets.slice(),holeCount:0,scale:'major',holeOverrides:[]}
  // Only for the editor's inverse height calculation. Keep the actual
  // printer envelope for the validated preview, commit, and every export.
  const sandbox={...p,height:limits.height[1]}
  unpinned={key,p:sandbox,d:design(sandbox)}
  return unpinned
 }
 function moveFold(i,z,ref){
  const {p,d}=ref||bare()
  const result=replanFoldHeight(p,d,i,z,{preview:true,nearest:true})
  limit=!result||Math.abs(result.actualHeight-z)>.2
  if(result){
   draft.offsets=[...result.design.foldOffsets]
   unpinned={key:JSON.stringify([draft.tube,draft.offsets]),p:{...p,foldOffsets:draft.offsets.slice()},d:result.design}
  }
 }
 function which(target){
  const g=target.closest('.handle')
  return g?(g.hasAttribute('data-hole')?{kind:'hole',i:+g.dataset.hole}:{kind:'fold',i:+g.dataset.fold}):null
 }
 function down(e){
  if(e.target.dataset.pipe){
   selection={kind:'tube',i:Math.floor(+e.target.dataset.pipe/2)}
   render();return
  }
  const hit=which(e.target)
  if(!hit||drag||e.button!==0||tuning)return
  e.preventDefault()
  selection=hit
  try{
   gestureId++
   drag={...hit,ceiling:layout.ceiling,scale:layout.scale,fine:hit.kind==='hole'&&e.shiftKey,pointer:e.pointerId,x:e.clientX,y:e.clientY,start:structuredClone(draft),z:hit.kind==='hole'?draft.holes[hit.i].z:dims().upperZ[hit.i],
    ref:hit.kind==='fold'?bare():null,scroll:$('.skScroll').scrollLeft}
   drag.step=layout.step;drag.fitScale=layout.scale;drag.scrollX=drag.x
   grabBounds()
   board.setPointerCapture(e.pointerId)
   render()
  }catch(e){drag=null;toast(errorMessage(e),true)}
 }
 // Pointer coordinates stay in the frame in which the user grabbed the
 // handle. Solver output is a display layer, never the input to the next drag.
 function holeTarget(e,dx,depth,z){
  const {i,start,step,fine}=drag
  const area=$('.skScroll'),rect=area.getBoundingClientRect()
  const lateral=e.clientX-drag.scrollX
  if(!fine&&Math.abs(lateral)>=3){
   if(lateral>0&&e.clientX>rect.right-18)area.scrollLeft+=12
   if(lateral<0&&e.clientX<rect.left+18)area.scrollLeft-=12
   drag.scrollX=e.clientX
  }
  const first=start.holes[i].column
  const exact=first+(dx+area.scrollLeft-drag.scroll)/step
  const previous=drag.lane??first
  // A small overlap prevents oscillation on tube and U-turn boundaries.
  const movable=!fine&&!locked(i,'column')
  let lane=clamp(Math.round(exact),1,base.n)
  if(linked&&Math.abs(exact-previous)<.5+Math.min(5/step,.12))lane=previous
  let column=movable?lane:first,height=z,turn=0
  if(linked&&movable&&lane===first){
   const {top,bottom}=drag
   const dir=first%2===0?1:-1
   const overTop=(depth-top)*drag.scale,underBottom=(bottom-depth)*drag.scale
   if(first>1&&overTop>(drag.turn===1?3:7)){
    column+=dir;height=clamp(2*top-depth,0,400);turn=1
   }else if(first<base.n&&underBottom>(drag.turn===-1?3:7)){
    column-=dir;height=clamp(2*bottom-depth,0,400);turn=-1
   }
  }
  if(locked(i,'z'))height=start.holes[i].z
  return {column,height,lane,turn}
 }
 function move(e){
  if(!drag||drag.pointer!==e.pointerId)return
  const {i,kind}=drag
  const fine=kind==='hole'&&e.shiftKey
  // A modifier change starts a new displacement at the current position.
  if(fine!==drag.fine&&drag.moved){
   gestureId++
   // Shift starts from what is on screen, even during a new search.
   if(drag.display){base=drag.display;draft=copy(base);unpinned=null}
   drag.start=structuredClone(draft)
   drag.x=drag.lastX;drag.y=drag.lastY;drag.scale=layout.scale
   drag.z=draft.holes[i].z;drag.scroll=$('.skScroll').scrollLeft
   drag.scrollX=drag.x;drag.lane=drag.position=drag.turn=drag.display=null
   grabBounds()
  }
  drag.lastX=e.clientX;drag.lastY=e.clientY
  const dx=e.clientX-drag.x,dy=e.clientY-drag.y
  if(!drag.moved&&Math.hypot(dx,dy)<2)return
  drag.fine=fine
  const automatic=linked&&!fine&&base.holes.length
  const decimals=fine?100:10
  const depth=drag.z-dy/drag.scale*(fine ? .1 : 1)
  const z=dy?clamp(Math.round(depth*decimals)/decimals,0,400):drag.z
  const target=kind==='hole'?holeTarget(e,dx,depth,z):{height:z}
  // Measure in CSS pixels before rounding to millimetres. Slow deliberate
  // motion accumulates from the last submitted target. Shift stays precise.
  const previous=drag.position
  const sameLane=previous?previous.column===target.column&&previous.turn===target.turn
   :!drag.moved&&(kind==='fold'||target.column===drag.start.holes[i].column)
  if(sameLane&&(target.height===(previous?.height??drag.z)
   ||(automatic&&Math.abs(dy-(previous?.dy??0))<=2)))return
  if(!drag.moved){drag.moved=true;before()}
  target.dy=dy
  drag.position=target;drag.lane=target.lane;drag.turn=target.turn
  if(kind==='hole'){
   draft.holes=drag.start.holes.map(pin)
   updateHole(i,{z:target.height,column:target.column})
  }else moveFold(i,z,drag.ref)
  drag.solution=drag.problem=drag.query=null
  candidate=null
  if(automatic){
   stop();suggest()
   pending=true;invalid=''
   if(drag.display){
    // Leave tubes, pitch, diameters and 3D guides on the last verified
    // preview. A dashed marker alone follows the new request.
    if(kind==='hole')showTarget(target)
    else{graph();inspector()}
   }else{
    quick=pitchPreview()
    graph();inspector()
    scene?.guides({holes:draft.holes,d:base,index:kind==='hole'?i:-1})
   }
   $('#view').classList.add('draftStale')
   status()
  }else{
   graph();inspector();schedule(false,110)
  }
 }
 function grabBounds(){
  if(drag.kind!=='hole')return
  const d=dims(),c=drag.start.holes[drag.i].column
  drag.bottom=d.bottom
  drag.top=c===1?d.inlet:d.upperZ[Math.floor((c-2)/2)]
 }
 function showTarget({column,height}){
  let marker=board.querySelector('.skTarget')
  if(!marker){
   marker=document.createElementNS('http://www.w3.org/2000/svg','circle')
   marker.setAttribute('class','skTarget')
   marker.setAttribute('r','13')
   marker.setAttribute('aria-hidden','true')
   board.append(marker)
  }
  marker.setAttribute('cx',layout.x(column))
  marker.setAttribute('cy',clamp(layout.y(height),14,layout.height-16))
 }
 function up(e){
  if(!drag||drag.pointer!==e.pointerId)return
  const {moved:changed,fine,i,kind,display,query}=drag
  drag=null
  if(!display)graph()
  if(changed)fine?schedule(false,0):runEdit(kind==='hole'?'move':'fold',i,query)
  else status()
 }
 function abort(e){if(drag?.pointer===e.pointerId){const moved=drag.moved;drag=null;if(moved)action('undo')}}
 function input(k,v,group=false){
  if(!base||!Number.isFinite(v))return
  const {i}=selection
  if(k==='z'&&(v<0||v>400)){inspector();toast(t('sketch.zRange'),true);return}
  if(k==='column'&&(!Number.isInteger(v)||v<1||v>base.n)){inspector();toast(t('sketch.chooseTube',{count:base.n}),true);return}
  before()
  try{
   if(k==='height')moveFold(selection.kind==='tube'?i-1:i,v)
   else if(k==='outer'||k==='wall')draft.tube[k]=v
   else{
    updateHole(i,{[k]:v})
   }
  }
  catch(e){toast(errorMessage(e),true)}
  candidate=null;graph();inspector()
  if(['height','outer','wall'].includes(k))runEdit('fold',i)
  else if(k==='column'||group&&k==='z')runEdit('move',i)
  else schedule()
 }
 function key(e){
  const hit=which(e.target)
  if(!hit)return
  selection=hit
  if(['Enter',' '].includes(e.key)){e.preventDefault();render();$('.skInspector input:not(:disabled)')?.focus();return}
  if(!e.key.startsWith('Arrow'))return
  e.preventDefault()
  const {i,kind}=hit,dy=e.key==='ArrowUp'?1:e.key==='ArrowDown'?-1:0
  if(dy){
   const z=kind==='hole'?draft.holes[i].z:dims().upperZ[i]
   input(kind==='hole'?'z':'height',+(z+dy*(e.shiftKey ? .1 : 1)).toFixed(3),linked&&!e.shiftKey)
  }
  else if(kind==='hole')input('column',clamp(draft.holes[i].column+(e.key==='ArrowLeft'?-1:1),1,base.n))
  board.querySelector('[data-'+kind+'="'+i+'"]')?.focus({preventScroll:true})
 }
 function action(k){
  if(!base)return
  if(k==='linked'||k==='single'){linked=k==='linked';comparison=message='';status();return}
  if(k==='tune'||k==='pair')return solve(k)
  if(k==='less'||k==='more')return solve('count',null,base.n+(k==='less'?-2:2))
  if(k.startsWith('select-')){
   selection={kind:'hole',i:+k.slice(7)}
   render()
   const area=$('.skScroll')
   area.scrollLeft=Math.max(0,layout.x(draft.holes[selection.i].column)-area.clientWidth/2)
   return
  }
  if(k==='tube'){selection={kind:'tube',i:0};render();return}
  if(k==='toggle'){
   const visible=$('#view').classList.toggle('draft3d')
   status();if(!visible)graph();return
  }
  if(k==='apply'&&candidate&&!pending&&!invalid){
   const item=candidate
   finish(false);commit(item.params,{design:item.design});return
  }
  if(k==='reset'){finish();init();return}
  if(k==='fit'){before();schedule(true,0);return}
  const a=k==='undo'?history:redo,b=k==='undo'?redo:history
  if(!a.length)return
  b.push(snapshot());restore(a.pop());comparison=message='';limit=false;graph();inspector();schedule(false,0)
 }
 return {init,finish,action,input,status,refreshLocale}
}
