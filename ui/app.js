import {getLanguage,setLanguage,t} from './i18n.js'
import {createSketch} from './sketch.js'
import {simulation} from './simulation.js'
import {CoreError,formatCoreMessage} from './core/src/messages.js'
import {defaults,noteFrequency} from './core/src/design.js'
import {playableNotes,sliderNote} from './core/src/playback.js'
import {Player,wav} from './core/src/audio.js'
import {readProject,readAudio,allowedQuality,projectJSON} from './core/src/project.js'
import {setInstrumentMode,releaseResolvedLayout} from './core/src/instrument-mode.js'
import {whistleResumeKeys} from './core/src/whistle.js'
import {holeSteps} from './core/src/holes.js'
import {estimatePrint,formatDuration} from './core/src/print-estimate.js'
import {parameters,parameterLabels,layoutLabels,opened,editHole} from './parameters.js'
import {createScene} from './scene.js'
import {labController} from './lab.js'
import {$,$$,btn,icon,esc,sel,row,num,hz,signed,range,seg,toast,dialog,close,askFile,download,work,cancel,report,plan,heightInfo,mm,cents,errorMessage} from './common.js'

const fresh=()=>({name:'',nameKey:'',p:{...defaults,holeCount:4,handSpan:120},audio:readAudio()})
const s={...fresh(),page:'design',dirty:true,d:null,m:null,notes:[],n:null,travel:0,rev:0,quality:.4,view:'solid',pan:false,plane:'long',angle:240,flip:false,cut:0,showTools:'',bodyOnly:false,color:0}
const examples=[
 ['C1-19-4-fdm','app.exampleMembrane','app.exampleMembraneDetails','AudioLines'],
 ['C2-U-auto-6','app.exampleSlide','app.exampleSlideDetails','MoveVertical'],
 ['C2-G2-interleaved','app.exampleDrone','app.exampleDroneDetails','Waves'],
 ['whistle-side-open','app.exampleWhistle','app.exampleWhistleDetails','Wind']]
const colors=[[.135,.325,.85],[.045,.54,.48],[.8,.29,.12],[.18,.21,.27],[.71,.73,.77]]
const history=[],future=[],player=new Player()
let last=null,failed=null,scene=null,clip,playing=false,sequence=false,pending=false,cue=null,raf,token=0,editIndex=0,proposals=[],exporting='',lastVolume=.25
try{scene=createScene($('#model'),$('#axes'))}catch(e){console.error(e);$('#stage').innerHTML=`<p class="warning" id="webglWarning">${t('app.webgl')}</p>`}
const lab=labController(s,{setAudio,change,stop})
const sim=simulation(s,scene)
const editor=createSketch(s,scene,{onDraft:toggleDraft,commit:change})
let requestedAction
function toggleDraft(on){
 s.sketch=on
 if(on)stop()
 $('#side').inert=on;$('#dock').inert=on
 document.body.classList.toggle('editing',on)
 renderHeader()
 if(!on){renderViewStatus();renderDock()}
}
function renderViewStatus(){
 const tag=$('#viewTop .status')
 if(!tag)return
 const z=!s.dirty&&heightInfo(s.d,s.p)
 if(z?.over&&s.m&&!failed){
  tag.className='status tooTall';tag.title=z.detail
  tag.innerHTML=icon('TriangleAlert',14)+z.text
  return
 }
 tag.title=''
 tag.className='status '+(failed?'invalid':!s.m?'busy':'')
 tag.innerHTML='<i></i>'+(failed?t('app.calculationFailed'):s.dirty?t('app.calculating'):!s.m?t('app.meshing'):t('app.ready'))
}
const snapshot=()=>structuredClone({name:s.name,nameKey:s.nameKey,p:s.p,audio:s.audio})
const clean=()=>s.d&&!s.dirty
const ready=()=>clean()&&s.m
const projectName=()=>s.name||(s.nameKey?t(s.nameKey):t('app.newProject'))
const fileName=()=>(s.name||'bass-tube').replace(/[^\p{L}\p{N}._-]/gu,'-')+'-'+s.d.note
const folder=()=>$('#modal')
function localizeControls(){
 $('#model')?.setAttribute('aria-label',t('shared.modelLabel'))
 const warning=$('#webglWarning')
 if(warning)warning.textContent=t('app.webgl')
 const drawer=$('.mobileSettings')
 if(drawer){drawer.setAttribute('aria-label',t('app.parameters'));drawer.querySelector('span').textContent=t('app.parameters')}
}
const disable=ok=>ok?'':'disabled'
function renderHeader(){
 $('#header').innerHTML=`<div class="brand"><img src="logo.svg" alt="">Bass Tube Studio</div>
 <nav>${[['design','Box',t('app.design')],['sound','AudioLines',t('app.acoustics')],['journal','NotebookText',t('app.measurements')]].map(([key,g,text])=>btn('page:'+key,g,text,s.page===key?'current':'')).join('')}</nav>
 <div class="actions"><span class="select language"><select data-key="language" aria-label="${t('language.label')}" title="${t('language.label')}">${[['en','EN'],['ru','RU']].map(([code,label])=>`<option value="${code}" lang="${code}" ${getLanguage()===code?'selected':''}>${label}</option>`).join('')}</select>${icon('ChevronDown',13)}</span>${btn('open','FolderOpen',t('app.open'),'ghost',t('app.openTitle'))}${btn('save','Save',t('app.save'),'ghost',t('app.saveTitle'),disable(clean()&&!s.sketch))}<span class="divider"></span>${btn('export','Download',t('app.export'),'primary',t('app.exportTitle'),disable(ready()&&!s.sketch))}</div>`
}
function renderSide(){
 const pane=$('#side'),y=pane.scrollTop,sub=pane.querySelector('.sub')?.open
 s.undo=!!history.length||s.dirty;s.redo=!!future.length
 pane.innerHTML=parameters({...s,name:projectName()})
 if(sub&&pane.querySelector('.sub'))pane.querySelector('.sub').open=true;pane.scrollTop=y
}
function renderView(){
 const view=$('#view')
 view.dataset.mode=s.view
 const modes={solid:[t('app.model'),'Box'],layout:[t('app.layout'),'PanelsLeftRight'],section:[t('app.section'),'Slice'],parts:[t('app.assembly'),'Layers'],sound3d:[t('app.waves'),'Waves']}
 $('#viewTop').innerHTML=`<div class="viewTabs">${seg('view',s.view,modes)}</div>
 <div class="status" role="status"></div>`
 renderViewStatus()
 $$('.viewTabs button').forEach(b=>b.title=b.textContent)
 editor.init();editor.status()
 $('#tools').innerHTML=`<div class="toolbox">${btn('expand',document.body.classList.contains('big')?'Minimize':'Maximize','','',t('app.expand'))}</div>
 <div class="toolbox">${btn('zoomIn','Plus','','',t('app.zoomIn'))}${btn('zoomOut','Minus','','',t('app.zoomOut'))}${btn('reset','Scan','','',t('app.resetCamera'))}${btn('pan','Hand','',s.pan?'active':'',s.pan?t('app.rotate'):t('app.pan'),`aria-pressed="${s.pan}"`)}${btn('tool:angles','Rotate3D','','',t('app.angles'))}${clean()&&s.d.holes.length&&['solid','parts'].includes(s.view)?btn('markers','Crosshair','',s.mark?'active':'',t('app.markers')):''}</div>
 <div class="toolbox">${btn('tool:color','Palette','','',t('app.appearance'))}${btn('grid','Grid2X2','','',t('app.grid'))}</div>`
 const opts=$('#options')
 opts.innerHTML=s.showTools==='angles'?['home','front','side','top'].map((k,i)=>btn('angle:'+k,'',[t('app.iso'),t('app.front'),t('app.right'),t('app.top')][i],'ghost')).join(''):
 s.showTools==='color'?'<div class="swatches">'+colors.map((c,i)=>btn('color:'+i,s.color===i?'Check':'','','',[t('app.blue'),t('app.green'),t('app.copper'),t('app.graphite'),t('app.silver')][i],`style="background:rgb(${c.map(x=>Math.round(x*255)).join(',')})"`)).join('')+'</div>'+btn('body',s.bodyOnly?'Eye':'EyeOff',s.bodyOnly?t('app.showParts'):t('app.bodyOnly'),'ghost'):''
 $('#view').classList.toggle('old',!!failed||s.dirty||!s.preview&&!s.m)
 $('#slice')?.remove()
 $('#controlsHint')?.remove()
 if(s.view==='solid'||s.view==='parts'){
  const hint=matchMedia('(pointer:coarse), (max-width:620px)').matches
   ?t('app.touchHint')
   :t('app.pointerHint')
  view.insertAdjacentHTML('beforeend',`<div id="controlsHint">${icon(s.pan?'Hand':'Rotate3D',16)}${s.pan?t('app.panHint'):hint}</div>`)
 }
 if(s.view==='section'){
  view.insertAdjacentHTML('beforeend',`<div id="slice">
  ${sel('plane',s.plane,{long:t('app.along'),across:t('app.across')},`aria-label="${t('app.sectionDirection')}"`)}
  <label>${t('app.cut')} ${range('cut',s.cut,-1,1,.005,`aria-label="${t('app.sectionDepth')}"`)}</label>
  ${s.plane==='long'?`<label>${t('app.angle')} ${range('sliceAngle',s.angle,0,359,1,`aria-label="${t('app.planeAngle')}"`)}<output>${s.angle}°</output></label>`:''}
  <div>${btn('flipCut','FlipVertical2','','ghost',t('app.flipSection'))}${btn('angle:cut','Crosshair','','ghost',t('app.faceSection'))}${btn('resetCut','RotateCcw','','ghost',t('app.resetSection'))}</div></div>`)
  updateCut()
 }
 sim.controls()
 renderStats()
}
function updateCut(){scene?.cut(s.plane,s.cut,s.angle,s.flip)}
function renderStats(){
 const {d,m}=s
 if(!d||s.dirty){$('#stats').innerHTML='';return}
 const est=m&&estimatePrint(m.volume,d.inlet,d.p.extrusionWidth)
 $('#stats').innerHTML=[
 ['Route',t('app.bore'),mm(num(d.L,0))],
 ['Cuboid',t('app.dimensions'),mm([d.w,d.d,d.inlet].map(x=>num(x,1,0)).join(' × '))],
 ['Weight',t('app.plaMass'),est?'≈ '+t('units.grams',{value:num(est.weightG,0)}):'…'],
 ['Clock3',t('app.printTime'),est?'≈ '+formatDuration(est.minutes):'…']
 ].map(([g,k,v])=>`<div title="${t('app.bodyEstimate')}">${icon(g,17)}<span>${k}</span><b>${v}</b></div>`).join('')
}
function renderPage(labOptions){
 document.body.dataset.page=s.page
 $('#view').hidden=s.page!=='design';$('#lab').hidden=s.page==='design'
 $('#dock').hidden=s.page==='journal'
 renderHeader();renderSide();renderView();renderDock();renderError();lab.render(labOptions)
}
function remember(){
 if(last){history.push(structuredClone(last));if(history.length>60)history.shift();future.length=0}
}
function setAudio(patch){
 stop();s.audio=readAudio({...s.audio,...patch});cancel('forecast','fit')
 if(clean())last=snapshot()
 syncSound()
}
function invalidate(){
 editor.finish(false);sim.dispose();s.rev++;stop()
 cancel('geo','mesh','stl','assist','import','analysis','fields','fit','forecast','recording','pcm')
 exporting='';s.dirty=true;s.m=null;s.preview=false;failed=null;clip=null;s.analysis=null;proposals=[]
 lab.invalidate()
 $('#error').innerHTML=''
}
async function change(p,{project,save=true,design}={}){
 const previous=s.n?.id??0
 invalidate()
 const rev=s.rev
 if(project){Object.assign(s,project);s.travel=0;scene?.newProject();$('#side').scrollTop=0;$('#side').classList.remove('drawer')}
 s.p=p
 renderPage()
 try{
  const d=design||(await plan('geo',p)).design
  if(rev!==s.rev)return
  if(save)remember()
  s.d=d;s.dirty=false;s.notes=playableNotes(d)
  s.n=s.notes[project?0:Math.min(previous,s.notes.length-1)]
  s.travel=s.n.travel||0;scene?.travel(s.travel);scene?.fingers(s.n.fingering||0)
  last=snapshot()
  renderHeader();renderView();renderSide();syncSound()
  const step=Math.min(.48,d.p.wall/1.1)
  const mesh=await work('mesh',{design:d,progressive:true,includeHead:true,step},'worker',preview=>{
   if(rev===s.rev){scene?.set(d,preview);s.preview=true;$('#view').classList.remove('old')}
  })
  if(rev!==s.rev)return
  s.m=mesh;scene?.set(d,mesh)
  renderHeader();renderView()
 }catch(e){
  if(e.name==='AbortError'||rev!==s.rev)return
  failed=e;stop()
  renderPage()
 }
}
function renderError(){
 const e=failed
 $('#error').innerHTML=e?`<div><b>${s.dirty?t('app.layoutFailed'):t('app.meshFailed')}</b><p>${esc(errorMessage(e))}</p>${s.dirty&&s.d?`<small>${t('app.lastModel')}</small>`:''}
  ${e.layoutDiagnostic?.alternative?btn('autoAlternative','Check',t('app.automaticAlternative',{from:e.layoutDiagnostic.fixedCount,to:e.layoutDiagnostic.alternative.count}),'quiet'):''}</div>
  <div class="bar">${last?btn(s.dirty?'restore':'undo','Undo2',t('app.restore'),'outline'):''}${btn('adjust','WandSparkles',t('app.findAlternatives'),'primary')}</div>`:''
}
function restore(project,save=false){if(project)change(project.p,{project,save})}
async function openProject(input,name,nameKey=''){
 const project=readProject(input)
 const marker=s.rev
 const {design}=await plan('import',project.params)
 if(marker!==s.rev)return
 close()
 await change(project.params,{project:{p:project.params,audio:project.audio,name,nameKey},design})
}
function projects(){
 dialog(t('app.projects'),`<div class="bar">${btn('new','FilePlus2',t('app.newProject'),'outline')}${btn('upload','FolderOpen',t('app.openJson'),'primary')}</div>
 <h3>${t('app.examples')}</h3>${examples.map(([f,title,sub,g],i)=>`<button class="example" data-do="example:${i}">${icon(g,21)}<span><b>${t(title)}</b><small>${t(sub)}</small></span>${icon('ChevronRight',16)}</button>`).join('')}
 <h3>${t('app.currentProject')}</h3><div class="bar"><input id="rename" maxlength="64" value="${esc(projectName())}" aria-label="${t('app.projectName')}">${btn('rename','Check',t('app.done'),'outline')}</div>`)
}
function adjustView(results){
 proposals=results
 dialog(t('app.alternatives'),results.length?results.map(({changes,summary},i)=>`<div class="variant"><b>${t('app.variant',{note:esc(summary.note),count:summary.n,height:mm(num(summary.height))})}</b>
 ${changes.map(({key,from,to})=>{
 const fmt=x=>Array.isArray(x)?t('app.arrayItems',{count:x.length}):typeof x==='boolean'?x?t('app.yes'):t('app.no'):layoutLabels()[x]||String(x)
 return '<p>'+esc(parameterLabels()[key]||key)+' &nbsp; '+esc(fmt(from))+' → <b>'+esc(fmt(to))+'</b></p>'
 }).join('')}${btn('choose:'+i,'Check',t('app.apply'),'outline')}</div>`).join(''):`<p>${t('app.noAlternatives')}</p>`)
}
async function assist(payload){
 const rev=s.rev
 dialog(t('app.parameterSearch'),`<div class="loading">${t('app.findingGeometry')}</div>`+btn('close','X',t('app.cancel'),'outline'))
 try{
  const out=await work('assist',payload,'worker',q=>{if($('.loading'))$('.loading').textContent=t('app.checkedVariants',{count:q.attempts})})
  if(rev!==s.rev)return
  if(out.results)return adjustView(out.results)
  close()
  const r=out.best||out.result
  if(!r||r.unchanged){
   renderSide()
   if(payload.countDraft)return change({...releaseResolvedLayout(s.p),count:payload.countDraft.count})
   return toast(formatCoreMessage(r?.reasonDetail??r?.reason)||t('app.noAdjustment'),true)
  }
  if(out.best||payload.zeroTuneDraft){
   const b=out.best
   proposals=[r]
   return dialog(t('app.proposal'),`<p>${b?t('app.proposedSpan',{before:mm(num(s.d.handSpan)),after:mm(num(b.span)),count:b.n}):t('app.proposedError',{before:cents(num(r.prevError,2)),after:cents(num(r.nextError,2))})}</p>${btn('choose:0','Check',t('app.apply'),'primary')}`)
  }
  if(r.snapped)toast(t('app.snapped'))
  change(r.params)
 }catch(e){if(e.name!=='AbortError'){close();report(e)}}
}
function source(value){
 if(value===s.p.source)return
 let p={...s.p,source:value}
 if(value==='whistle'){
  p.whistleResume=Object.fromEntries(whistleResumeKeys.map(k=>[k,p[k]]))
  p={...releaseResolvedLayout(p),count:0,sliderSteps:0,droneNote:'',termination:p.whistleTermination}
 }else{
  p={...p,...p.whistleResume,whistleTermination:p.termination,termination:'open'}
  if(p.holeCount)p.sliderSteps=0
  delete p.whistleResume
 }
 change(p)
}
function changeHoles(count,custom){
 const p=releaseResolvedLayout(s.p)
 if(p.scale==='custom'){
  let a=custom||p.customSteps.slice(0,count)
  if(a.length<count){const k=Array.from({length:24},(_,i)=>i+1).find(n=>n>(a.at(-1)||0))||Array.from({length:24},(_,i)=>i+1).find(n=>!a.includes(n));a=[...a,k].sort((a,b)=>a-b)}
  p.customSteps=a
 }
 change({...p,holeCount:count,holeOverrides:p.holeOverrides.slice(0,count)})
}
function param(key,value){
 let p={...s.p},base=s.d
 if((key==='height'||key==='headReserve')&&clean()){
  // A change to the printer does not change an already chosen fingering.
  if(!p.count&&!p.placementResolved)p.count=base.n
  return change({...p,[key]:value})
 }
 if(key==='kind')return change(setInstrumentMode(p,value,base?.note))
 if(key==='count'&&clean())return assist({countDraft:{raw:p,count:+value}})
 if(key.startsWith('fold.')&&clean())return assist({foldDraft:{raw:p,base,index:+key.split('.')[1],target:value,nearest:true}})
 if(key==='symHeight'&&clean())return assist({heightDraft:{raw:p,target:value,count:p.count}})
 if(key==='scale'&&value==='custom')p.customSteps=holeSteps(p)
 if(key==='mode'&&clean()){
  if(value==='length')p.length=+base.L.toFixed(5)
  else p.note=base.note
 }
 if(key==='count'){p=releaseResolvedLayout(p);value=+value}
 if(key==='sliderSteps'&&value===0)return change(setInstrumentMode(p,'melody'))
 if(key==='symmetric'&&value)p={...p,autoFitFolds:false,foldOffsets:[]}
 if(p.placementResolved&&['note','length','mode','scale','holeDiameter','autoHoleDiameter','handSpan','holeSide','fingerClearance','layout','symmetric','sliderKind','sliderSteps','autoFitFolds','termination'].includes(key))p=releaseResolvedLayout(p)
 change({...p,[key]:value})
}
function edit(action){
 const raw=s.p,base=s.d,index=editIndex,h=base.holes[index],q=k=>$('[data-key="h.'+k+'"]')
 const group=q('group').checked
 const val=k=>q(k).value===String(+h[k].toFixed(4))?h[k]:q(k).valueAsNumber
 const patch={column:val('column'),z:val('z'),angle:val('angle')}
 if(action==='moveHole')return assist({placement:{raw,base,index,patch,group,nearest:true,full:true}})
 if(action==='resizeHole')return assist({diameterDraft:{raw,base,index,diameter:val('diameter'),group}})
 const pins=Array.from({length:raw.holeCount},(_,i)=>!raw.placementResolved&&raw.holeOverrides[i]||{})
 pins[index]=Object.fromEntries(['column','z','angle','diameter'].filter(k=>$('[data-key="pin.'+k+'"]').checked).map(k=>[k,val(k)]))
 close()
 change({...raw,placementResolved:false,resolvedCount:0,holeOverrides:pins})
}
function parts(){
 const wh=s.d.p.whistle
 return [['body',t('app.body'),'Box'],['mouthpiece',wh?t('app.whistleHead'):t('app.mouthpiece'),'Component'],
 ...(!wh||wh.cover==='separate'?[['cap',wh?t('app.cover'):t('app.cap'),'Disc3']]:[]),
 ...(s.d.slider?[[s.d.slider.returns?'slider':'end',s.d.slider.returns?t('app.movingBends'):t('app.slideEnd'),'MoveVertical']]:[])]
}
function exportPanel(){
 if(!ready())return
 const opts=allowedQuality(s.p.wall,[.1,.15,.2,.25,.3,.4,.5,.6,.8,1,1.2,1.5,2])
 if(!opts.includes(s.quality))s.quality=opts.at(-1)
 const z=heightInfo(s.d,s.p)
 dialog(t('app.export'),`${z.over?'<p class="warning">'+z.detail+' '+t('app.heightExport')+'</p>':''}<p class="hint">${t('app.stlHint')}</p>
 ${row(t('app.meshStep'),sel('quality',s.quality,Object.fromEntries(opts.map(v=>[v,mm(num(v,2))])),exporting?'disabled':''))}
 <div class="exportList">${parts().map(([part,label,glyph])=>`<div class="bar">${icon(glyph,20)}<b>${label}</b>${btn('stl:'+part,'Download',exporting===part?t('app.creating'):'STL','outline',t('app.downloadPart',{part:label}),disable(!exporting))}</div>`).join('')}</div>
 ${s.d.drone?`<p>${t('app.droneParts')}</p>`:''}
 <p class="hint">${t('app.printHint')}</p>
 ${btn('page:journal','NotebookText',t('app.openMeasurements'),'quiet')}`, 'exportDialog')
}
async function exportSTL(part){
 if(!ready()||exporting)return
 const rev=s.rev,design=s.d
 exporting=part;exportPanel()
 try{
  const {buffer,triangles}=part==='end'?await work('stl',{job:'end',design}):await work('stl',part==='body'?{design,exporting:true,step:s.quality}:{design,exportPart:part},'worker')
  if(rev!==s.rev||!ready())return
  download(fileName()+'-'+part+'.stl',buffer,'model/stl')
  toast(t('app.stlReady',{count:num(triangles,0)}))
 }catch(e){if(e.name!=='AbortError'){
   exporting='';exportPanel()
   $('.exportList')?.insertAdjacentHTML('afterend','<p class="warning">'+esc(errorMessage(e))+'</p>')
   return
  }}
 exporting='';if(folder().open&&folder().classList.contains('exportDialog'))exportPanel()
}
function dots(n){
 return s.d.slider?'<small>'+mm(num(n.travel))+'</small>':'<div class="dots">'+s.d.holes.map((_,i)=>'<i class="'+(i<n.fingering?'open':'')+'"></i>').join('')+'</div>'
}
function synth(){
 return s.audio.excitation==='impulse'?t('app.impulse'):hz(s.audio.model==='physical'?s.analysis?.soundingFrequency:s.n?.frequency)
}
function renderDock(){
 if(s.sketch&&$('.draftDock'))return
 const dock=$('#dock')
 if(!clean()){dock.innerHTML='<div class="placeholder">'+(failed?t('app.fixToPlay'):t('app.fingeringLoading'))+'</div>';return}
 const slider=s.d.slider
 const n=s.n
 dock.innerHTML=`<div class="dockHead"><h2>${icon('Music2',19)}${slider?t('app.positions'):t('app.fingerings')}</h2>
 ${!slider?`<div class="resLabel">${t('app.resonance')} <b>${hz(n.frequency)}</b> <span>·</span> ${cents(signed(n.cents,2))}</div>`:''}
 ${slider?`<div class="travel" title="${t('app.resonanceSummary',{frequency:hz(n.frequency),error:cents(signed(n.cents,2))})}">${range('travel',s.travel,0,slider.travel,'any',`aria-label="${t('app.slideTravel')}"`)}<span>${mm(num(s.travel))}</span><b class="sliderNote">${esc(n.note)} · ${hz(n.frequency)}</b></div>`:''}
 <div class="dockLinks">${btn('audioSettings','SlidersHorizontal',t('app.sound'),'ghost',t('app.soundSettings'))}${btn('wav','Download','WAV','ghost',t('app.saveWav'))}</div></div>
 <div class="notes">${s.notes.map((note,i)=>`<button data-do="note:${i}" aria-pressed="${n.id===i}" class="key ${n.id===i?'selected':''} ${cue===i?'live':''}" title="${t('app.pitchSummary',{target:hz(note.target),frequency:hz(note.frequency),error:cents(signed(note.cents,2))})}">
 <strong>${esc(note.note)}</strong>${dots(note)}<span>${hz(note.frequency)}</span></button>`).join('')}</div>
 <div class="transport">
 ${btn('play',playing||pending?'Square':'Play','','play',playing||pending?t('app.stop'):t('app.play'),`data-playing="${playing||pending}"`)}
 ${btn('sequence','ListMusic',t('app.scale'),sequence&&(pending||playing)?'selected outline':'outline',t('app.playAll'))}
 <canvas id="wave" aria-label="${t('app.waveform')}"></canvas>
 <div id="clock">0:00</div>
 <div class="volume">${btn('mute',s.audio.volume?'Volume2':'VolumeX','','ghost',t('app.toggleSound'))}${range('volume',s.audio.volume,0,.7,.01,`aria-label="${t('app.volume')}"`)}</div>
 </div>
 <div class="toneLine"><b>${esc(n.note)}</b><span>${t('app.target')} <b>${hz(n.target)}</b></span><span>${t('app.resonance')} <b>${hz(n.frequency)}</b> <em>${cents(signed(n.cents,2))}</em></span><span>${t('app.synth')} <b id="pitch">${synth()}</b></span></div>`
 drawWave()
}
function drawWave(){
 const canvas=$('#wave')
 if(!canvas||!canvas.clientWidth)return
 const w=canvas.width=canvas.clientWidth*2,h=canvas.height=canvas.clientHeight*2
 const ctx=canvas.getContext('2d'),data=clip?.data
 const time=player.elapsed||0,duration=clip?data.length/clip.sampleRate:s.audio.duration
 let peak=.0001
 if(data)for(let i=0;i<data.length;i+=7)peak=Math.max(peak,Math.abs(data[i]))
 for(let x=2;x<w;x+=7){
  let amp=0
  if(data)for(let j=Math.floor(x*data.length/w);j<Math.min(data.length,(x+7)*data.length/w);j+=2)amp=Math.max(amp,Math.abs(data[j]))
  const y=Math.max(2,Math.min(h,amp/peak*h*.93))
  ctx.fillStyle=x/w<=time/duration?'#285aff':'#94adff'
  ctx.beginPath();ctx.roundRect(x,(h-y)*.5,4,y,2);ctx.fill()
 }
 const fmt=v=>'0:'+String(Math.floor(v)).padStart(2,'0')
 $('#clock').textContent=pending?t('app.synthesizing'):fmt(time)+' / '+fmt(Math.ceil(duration))
 if(playing){sim.update(clip,time,sequence?s.notes:[s.n]);cancelAnimationFrame(raf);raf=requestAnimationFrame(drawWave)}
}
function stop(){
 token++;cancel('play');player.stop();playing=false;pending=false;cue=null;sequence=false
 cancelAnimationFrame(raf)
 if(clean())renderDock()
}
async function play(all=false){
 if(!clean()||s.sketch)return
 stop()
 const t=token
 try{
  const ctx=player.context??=new AudioContext()
  const resume=ctx.resume()
  sequence=all;pending=true;renderDock()
  const visual=s.view==='sound3d'&&s.page==='design'
  const result=(!all&&visual&&sim.clip())||await work('play',{job:'pcm',design:s.d,notes:all?s.notes:[s.n],audio:s.audio,sequence:all,visual})
  await resume
  if(t!==token)return
  clip=result;pending=false
  await player.play(result.data,result.sampleRate,{cues:result.cues,
   onCue:c=>{cue=c?.id??null;$$('.key').forEach((el,i)=>el.classList.toggle('live',cue===i))
    if(s.d.slider)scene?.travel(s.notes[cue]?.travel??s.travel);else scene?.fingers((s.notes[cue]||s.n).fingering||0)},
   onState:active=>{playing=active;if(active)sim.start(clip,sequence);else{sim.end();sequence=false;clip=s.sample;cancelAnimationFrame(raf);scene?.travel(s.travel)}renderDock()}
  })
 }catch(e){if(t===token){stop();report(e)}}
}
async function downloadAudio(all){
 if(!clean())return
 const rev=s.rev,config=s.audio,n=s.n
 close()
 const result=await work('wav',{job:'pcm',design:s.d,notes:all?s.notes:[n],audio:config,sequence:all})
 if(rev!==s.rev||config!==s.audio||n!==s.n)return
 download(fileName()+'-'+(all?'scale':n.note)+'.wav',wav(result.data,result.sampleRate),'audio/wav')
 toast(t('app.wavReady'))
}
function syncSound(){
 clip=s.sample=s.analysis=null
 cancel('pcm','fields','analysis','wav')
 if(!clean())return
 const arg={design:s.d,notes:[s.n],audio:s.audio}
 renderDock();lab.render();sim.load()
 work('pcm',{job:'pcm',...arg}).then(v=>{s.sample=v;if(!playing&&!pending){clip=v;drawWave()}}).catch(report)
 work('analysis',{job:'analysis',...arg}).then(v=>{s.analysis=v;if($('#pitch'))$('#pitch').textContent=synth();lab.analysis()}).catch(report)
}
function selectNote(id,travel){
 if(!clean()||s.sketch)return
 stop()
 if(travel!==undefined){
  const n=sliderNote(s.d,travel)
  try{n.target=noteFrequency(n.note,s.p.a4)}catch{n.target=undefined} s.n=n
 }else s.n=s.notes[id]
 s.travel=s.n.travel||0;scene?.travel(s.travel);scene?.fingers(s.n.fingering||0)
 const scroll=$('.notes')?.scrollLeft
 syncSound()
 if($('.notes'))$('.notes').scrollLeft=scroll||0
}
function page(key){
 if(s.page!==key)$('#lab').scrollTop=0
 close();if(key==='journal')stop()
 $('#side').classList.remove('drawer');s.page=key;s.showTools='';document.body.classList.remove('big')
 renderPage();sim.load(playing?clip:null,sequence);scene?.draw()
}
async function act(action){
 const [k,v]=action.split(':'),i=+v
 if(k==='sk')return editor.action(v)
 if(k==='discardDraft'){
  close();editor.finish();return act(requestedAction)
 }
 if(s.sketch&&['page','view','projects','open','drawer'].includes(k)){
  if(action==='view:layout')return
  requestedAction=action
  return dialog(t('app.leaveDraft'),`<p>${t('app.draftWarning')}</p><div class="bar">${btn('close','ArrowUpDown',t('app.keepEditing'),'primary')}${btn('discardDraft','X',t('app.discard'),'outline')}</div>`)
 }
 if(s.sketch&&['save','export','new','wav','undo','redo','play','sequence','note','audioSettings'].includes(k))return
 if(k==='showWaves'){
  s.view='sound3d';scene?.mode(s.view);page('design');return
 }
 if(k==='page')return page(v)
 if(k==='open'||k==='projects'){stop();projects();return}
 if(k==='new'){close();restore(fresh(),true);return}
 if(k==='rename'){s.name=$('#rename').value.trim();s.nameKey='';if(clean())last=snapshot();renderSide();close();return}
 if(k==='upload')return askFile('.json,application/json',async f=>{
  try{
   const text=await f.text()
   let data
   try{data=JSON.parse(text)}catch{throw new CoreError('project.invalidFormat')}
   await openProject(data,f.name.replace(/\.json$/i,''))
  }catch(e){close();throw e}
 })
 if(k==='example'){const [file,name]=examples[i];return openProject(await (await fetch('./core/examples/'+file+'.json')).json(),'',name)}
 if(k==='save'&&clean()){download(fileName()+'.json',projectJSON(s.p,s.audio));toast(t('app.savedProject'));return}
 if(k==='close')return close()
 if(k==='undo'){if(s.dirty)return restore(last);if(history.length){future.push(snapshot());restore(history.pop())}return}
 if(k==='redo'&&future.length){if(clean())history.push(snapshot());restore(future.pop());return}
 if(k==='restore')return restore(last)
 if(k==='source')return source(v)
 if(k==='release')return change(releaseResolvedLayout(s.p))
 if(k==='holes')return changeHoles(s.p.holeCount+i)
 if(k==='interval'){
  const steps=new Set(s.p.customSteps)
  if(steps.has(i))steps.delete(i);else if(steps.size<8)steps.add(i);else return toast(t('app.intervalLimit'))
  return changeHoles(steps.size,[...steps].sort((a,b)=>a-b))
 }
 if(k==='adjust')return assist({adjust:true,params:s.p})
 if(k==='choose'){const r=proposals[i];close();return change(r.params)}
 if(k==='edit'&&clean()){editIndex=i;return dialog(t('app.holeTitle',{number:i+1,note:s.d.fingerings[i+1].note}),editHole(s,i))}
 if(['moveHole','resizeHole','lockHole'].includes(k))return edit(k)
 if(k==='ergonomic')return assist({ergonomic:true,params:s.p})
 if(k==='zero')return assist({zeroTuneDraft:{raw:s.p,base:s.d,index:null}})
 if(k==='export')return exportPanel()
 if(k==='stl')return exportSTL(v)
 if(k==='wav')return dialog(t('app.saveWav'),`<p>${t('app.wavOptions')}</p><div class="bar">`+btn('soundFile:one','Music2',t('app.soundNote',{note:s.n.note}),'outline')+btn('soundFile:scale','ListMusic',t('app.scale'),'primary')+'</div>')
 if(k==='soundFile')return downloadAudio(v==='scale')
 if(k==='note'){selectNote(i);return}
 if(k==='previewNote'){selectNote(i);return play()}
 if(k==='play'||k==='simPlay')return playing||pending?stop():play()
 if(k==='sequence')return sequence&&(playing||pending)?stop():play(true)
 if(k==='mute'){if(s.audio.volume)lastVolume=s.audio.volume;return setAudio({volume:s.audio.volume?0:lastVolume})}
 if(k==='drawer')return $('#side').classList.toggle('drawer')
 if(k==='hideSide')return $('#side').classList.remove('drawer')
 if(k==='help')return dialog(t('app.controls'),`<p>${t('app.help1')}</p><p>${t('app.help2')}</p><p>${t('app.help3')}</p><p>${t('app.help4')}</p><p>${t('app.help5')}</p><p>${t('app.help6')}</p><p>${t('app.help7')}</p>`)
 if(k==='autoAlternative'&&failed?.layoutDiagnostic?.alternative)return change({...s.p,...failed.layoutDiagnostic.alternative.patch})
 if(k==='view'){
  if(s.view===v)return
  editor.finish()
  s.view=v;s.bodyOnly=false;s.showTools=''
  scene?.mode(v);renderView();sim.load(playing?clip:null,sequence);return
 }
 if(k==='simulate')return sim.toggle()
 if(k==='pan'){s.pan=!s.pan;scene?.pan(s.pan);renderView();return}
 if(k==='flipCut'){s.flip=!s.flip;updateCut();return}
 if(k==='resetCut'){s.cut=0;s.angle=240;s.flip=false;s.plane='long';scene?.reset();renderView();return}
 if(k==='expand'){document.body.classList.toggle('big');renderView();return}
 if(k==='zoomIn'||k==='zoomOut')return scene?.scale(k==='zoomIn'?1.2:1/1.2)
 if(k==='reset'){s.pan=false;scene?.pan(false);scene?.reset();renderView();return}
 if(k==='markers'){s.mark=!s.mark;scene?.mark(s.mark);renderView();return}
 if(k==='grid')return $('#view').classList.toggle('noGrid')
 if(k==='tool'){s.showTools=s.showTools===v?'':v;renderView();return}
 if(k==='angle'){scene?.pose(v);s.showTools='';renderView();return}
 if(k==='color'){s.color=i;scene?.color(colors[i]);renderView();return}
 if(k==='body'){s.bodyOnly=!s.bodyOnly;scene?.bodyOnly(s.bodyOnly);renderView();return}
 return lab.act(k,v)
}
document.addEventListener('click',e=>{
 if(e.target.matches('.number'))e.target.querySelector('input')?.focus()
 const b=e.target.closest('[data-do]')
 if(s.showTools&&!e.target.closest('#tools,#options')){s.showTools='';$('#options').innerHTML=''}
 if(b&&!b.disabled)act(b.dataset.do).catch(report)
 if($('#side').classList.contains('drawer')&&!e.target.closest('aside,dialog,[data-do="drawer"]'))$('#side').classList.remove('drawer')
})
document.addEventListener('toggle',e=>{const key=e.target.dataset?.section;if(key&&e.target.isConnected)e.target.open?opened.add(key):opened.delete(key)},true)
document.addEventListener('change',e=>{
 const el=e.target,key=el.dataset.key
 if(!key||/^(pin|h)\./.test(key))return
 const v=el.type==='checkbox'?el.checked:el.type==='number'||el.type==='range'?el.valueAsNumber:el.value
 if(typeof v==='number'&&!Number.isFinite(v)){toast(t('app.numberRequired'),true);renderSide();return}
 if(key==='language'){
  if(v===getLanguage())return
  setLanguage(v,{remember:true})
  const scroll=$('.notes')?.scrollLeft
  localizeControls();renderPage({preserveResults:true});editor.refreshLocale();scene?.draw()
  if(scroll&&$('.notes'))$('.notes').scrollLeft=scroll
  $('[data-key=language]').focus({preventScroll:true})
  return
 }
 if(key==='quality'){s.quality=+v;return}
 if(key==='volume')return setAudio({volume:v})
 if(key==='travel')return selectNote(null,v)
 if(key==='skNote')return editor.action('select-'+v)
 if(key.startsWith('sk.'))return editor.input(key.slice(3),v)
 if(['cut','sliceAngle','instant'].includes(key))return
 if(['signal','slow'].includes(key))return sim.input(key,v)
 if(key==='plane'){s.plane=v;s.cut=0;s.flip=false;renderView();return}
 if(el.closest('#side'))param(key,v)
 else lab.input(key,v,el)
})
document.addEventListener('input',e=>{
 const el=e.target,k=el.dataset.key
 if(el.type==='range')el.style.setProperty('--pct',(el.value-el.min)/(el.max-el.min)*100+'%')
 if(k==='cut'){s.cut=+el.value;updateCut()}
 if(k==='sliceAngle'){s.angle=+el.value;$('#slice output').textContent=s.angle+'°';updateCut()}
 if(k==='instant')sim.input(k,+el.value)
 if(k==='travel'){scene?.travel(+el.value);$('.travel span').textContent=mm(num(+el.value))}

 lab.live(k,el)
})
document.addEventListener('keydown',e=>{
 const input=e.target.matches('input,select,textarea')
 if(e.key==='Escape'){
  sim.pause()
  if(s.pan){s.pan=false;scene?.pan(false)}
  stop();if(!folder().open){$('#side').classList.remove('drawer');document.body.classList.remove('big');renderView()}
 }
 if(input&&!e.target.matches('select')&&e.key==='Enter'){e.preventDefault();e.target.blur();return}
 if(input||folder().open)return
 if(s.sketch){
  if((e.metaKey||e.ctrlKey)&&e.code==='KeyZ'){e.preventDefault();editor.action(e.shiftKey?'redo':'undo')}
  if((e.metaKey||e.ctrlKey)&&e.code==='KeyS'){e.preventDefault();toast(t('app.applyDraftFirst'))}
  return
 }
 if((e.metaKey||e.ctrlKey)&&e.code==='KeyS'){e.preventDefault();act('save')}
 if((e.metaKey||e.ctrlKey)&&e.code==='KeyZ'){e.preventDefault();act(e.shiftKey?'redo':'undo')}
 if(e.code==='Space'&&!e.repeat&&(!e.target.matches('button')||e.target.matches('.key'))){e.preventDefault();act('play')}
 if(/^[1-9]$/.test(e.key)&&+e.key<=s.notes.length)selectNote(+e.key-1)
})
folder().addEventListener('click',e=>{
 if(e.target===folder()&&(e.offsetX<0||e.offsetY<0||e.offsetX>folder().offsetWidth||e.offsetY>folder().offsetHeight))close()})
folder().addEventListener('close',()=>{if(!folder().open){cancel('assist','stl','import');exporting='';if($('#modal #toast'))document.body.append($('#toast'));folder().replaceChildren()}})
window.addEventListener('pagehide',stop)
window.addEventListener('resize',drawWave)
$('#header').insertAdjacentHTML('afterend',btn('drawer','SlidersHorizontal',t('app.parameters'),'mobileSettings'))
localizeControls()
change(s.p,{save:false})
