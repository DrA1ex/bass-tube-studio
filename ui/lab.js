import {noteName} from './core/src/design.js'
import {audioRanges} from './core/src/project.js'
import {referenceProfile,balancedProfile,startingCalibration} from './core/src/reference-profile.js'
import {physicalCalibrationRanges,physicalCalibrationDefaults,parseCalibrationProfile,calibrationProfileJSON} from './core/src/physical-calibration.js'
import {sampleField} from './core/src/acoustic-field.js'
import {comparePrintCheck,matchPrintForecast,parsePrintCheck,printCheckJSON} from './core/src/print-check.js'
import {formatCoreMessage} from './core/src/messages.js'
import {$,btn,icon,esc,sel,row,num,hz,signed,number,toggle,range,table,toast,dialog,close,askFile,download,work,cancel} from './common.js'
import {t,getLanguage} from './i18n.js'

const tr=(key,values)=>t('lab.'+key,values)
const calKeys=['filmTension','filmDamping','emissionBalance','pitchCents','lossScale','sealBias','contactResponse','modalRadiation','feedback','complianceMl','bend3d']
const profiles=[
 ['thinFilm',startingCalibration],['baseline',physicalCalibrationDefaults],
 ['referenceProfile',referenceProfile.calibration],['balancedProfile',balancedProfile.calibration]
]
const params=['duration','brightness','breath','volume','droneLevel']
const forecastSources={'physical-model':'physicalForecast','tuning-proposal':'tuningForecast','measurement-assisted-tuning':'measuredTuningForecast'}
const title=(g,name)=>'<h3>'+icon(g)+name+'</h3>'
const metric=(label,v,unit=tr('hz'))=>`<div class="metric"><small>${label}</small><b>${v} <small>${unit}</small></b></div>`
const settingValue=v=>typeof v==='boolean'?tr(v?'yes':'no'):v.toLocaleString(getLanguage(),{maximumFractionDigits:6})
const coreText=value=>esc(formatCoreMessage(value))
const errorText=e=>'<p class="warning">'+coreText(e.messageDetail??e.message)+'</p>'
function graph(canvas,series,low,high,xMax,unit){
 if(!canvas||!canvas.clientWidth)return
 const w=canvas.clientWidth,h=canvas.clientHeight,r=2
 canvas.width=w*r;canvas.height=h*r
 const ctx=canvas.getContext('2d');ctx.scale(r,r)
 const x=v=>34+v/xMax*(w-63),y=v=>8+(high-v)/(high-low)*(h-32)
 ctx.font='10px Inter, sans-serif';ctx.fillStyle='#74829b';ctx.strokeStyle='#e5ebf5';ctx.textAlign='right'
 for(let i=0;i<5;i++){
  const v=low+(high-low)*i/4
  ctx.fillText(num(v,high<=1?1:0),28,y(v)+3)
  ctx.beginPath();ctx.moveTo(34,y(v));ctx.lineTo(w-26,y(v));ctx.stroke()
 }
 ctx.textAlign='center'
 const steps=w<380?3:6
 for(let i=0;i<=steps;i++)ctx.fillText(num(i*xMax/steps,0)+(i===steps?' '+unit:''),x(i*xMax/steps),h-4)
 series.forEach(([values,color])=>{
  ctx.strokeStyle=color;ctx.lineWidth=1.8;ctx.lineJoin='round';ctx.beginPath()
  values.forEach(([f,db],i)=>ctx[i?'lineTo':'moveTo'](x(f),y(db)))
  ctx.stroke()
  const fill=ctx.createLinearGradient(0,0,0,h)
  fill.addColorStop(0,color+'2a');fill.addColorStop(1,color+'00')
  ctx.lineTo(x(values.at(-1)[0]),y(low));ctx.lineTo(x(values[0][0]),y(low));ctx.closePath()
  ctx.fillStyle=fill;ctx.fill()
 })
}
export function labController(s,{setAudio,change,stop}){
 let journal=null,conditions='',entry=null,record=null,proposal=null,fields=null,radiators=null,revision=0
 const lab=$('#lab')
 const matches=()=>journal&&matchPrintForecast(journal.forecast,{design:s.dirty?null:s.d,audio:s.audio,travel:s.travel})
 const canTransfer=()=>matches()?.geometry&&matches().travel
 const matchReady=()=>canTransfer()&&journal.takes.length&&s.d.holes.length
 const basicSettings=()=>`<div class="fields">
 ${row(tr('model'),sel('audio.model',s.audio.model,{simple:tr('simple'),physical:tr('physical')}))}
 ${row(tr('excitation'),sel('audio.excitation',s.audio.excitation,{sustain:tr('sustain'),impulse:tr('impulse')}))}
 ${row(tr('scaleTempo'),sel('audio.bpm',s.audio.bpm,{60:'60 BPM',90:'90 BPM',120:'120 BPM',150:'150 BPM'}))}
 ${params.filter(k=>k!=='droneLevel'||s.d?.drone).map(k=>row(tr(k),number('audio.'+k,s.audio[k],audioRanges[k],.01,''))).join('')}
 </div>`
 function audioSettings(){
  dialog(tr('audioSettings'),basicSettings()+btn('page:sound','Activity',tr('soundAndCalibration'),'outline')+btn('close','Check',tr('done'),'primary'),'playerSettings')
 }
 function calibration(){
  return `<div class="box">${title('SlidersHorizontal',tr('calibration'))}
  <div class="pair">${profiles.map(([key],i)=>btn('profile:'+i,'',tr(key),'outline')).join('')}</div>
  <div class="pair">${calKeys.map(k=>k==='bend3d'?toggle('cal.'+k,!!s.audio.calibration[k],tr(k)):row(tr(k),number('cal.'+k,s.audio.calibration[k],physicalCalibrationRanges[k],.01,''))).join('')}</div>
  <div class="bar">${btn('loadProfile','FolderOpen',tr('openProfile'),'outline')}${btn('saveProfile','Download',tr('saveProfile'),'outline')}</div>
  <p class="hint">${tr('calibrationHint')}</p></div>`
 }
 function sound(){
  const {n,d,audio}=s
  if(!n||s.dirty)return `<div class="box">${tr('soundUnavailable')}</div>`
  return `<div class="bar"><h1>${esc(tr('soundHeading',{note:n.note}))}</h1>${btn('audioSettings','SlidersHorizontal',audio.model==='physical'?tr('physicalModel'):tr('simpleModel'),'outline')}</div>
  <div class="box" id="frequencies"></div>
  <div class="box"><div class="bar">${title('Activity',d.p.whistle?tr('inletAdmittance'):tr('inletImpedance'))}<small>${tr('physicalModel')}</small></div>
  <canvas class="chart" id="curve"></canvas><div id="peaks"></div></div>
  <div class="box"><div class="bar">${title('Waves',tr('acousticField'))}${btn('showWaves','Waves',tr('showWaves'),'outline')}${btn('field','ChartLine',tr('calculateField'),'outline')}</div>
  <div id="field"><p class="hint">${tr('fieldHint')}</p></div></div>
  ${d.p.whistle?'':`<div class="box"><div class="bar">${title('Radio',tr('radiation'))}${btn('radiators','Activity',tr('compareSources'),'outline')}</div><div id="radiators" class="hint">${tr('radiationHint')}</div></div>`}
  <div class="box">${title('Music2',d.slider?tr('sliderPositions'):tr('tuningAndFingerings'))}
  ${table([d.slider?tr('travelMm'):tr('holesOpen'),tr('note'),tr('targetHz'),tr('resonanceHz'),tr('deltaCents')],s.notes.map((v,i)=>[d.slider?num(v.travel):v.fingering,btn('previewNote:'+i,'Play',v.note,'quiet'),num(v.target,2),num(v.frequency,2),signed(v.cents,2)]))}
  ${d.drone?`<p>${esc(tr('droneSummary',{note:d.drone.note,frequency:hz(d.drone.frequency),length:num(d.drone.L)}))}</p>`:''}</div>
  ${calibration()}
  <div class="box">${title('Info',tr('modelLimits'))}<p class="hint">${tr('modelLimitsHint')}</p></div>`
 }
 function analysis(){
  const {analysis:a,n,audio}=s
  if(s.page!=='sound'||!$('#frequencies'))return
  const i=s.d.slider?0:n.fingering
  const measured=canTransfer()?comparePrintCheck(journal.forecast,journal.takes).rows[i]?.measuredHz:null
  const f=audio.model==='simple'?n.frequency:a?.soundingFrequency
  const position=s.d.slider?tr('travel',{travel:num(n.travel)}):tr('openOf',{open:n.fingering,total:s.d.holes.length})
  $('#frequencies').innerHTML=`<div class="metrics">${metric(tr('target'),num(n.target,2))}${metric(tr('channelResonance'),num(n.frequency,2))}${audio.excitation==='impulse'?metric(tr('synthesized'),tr('impulse'),''):metric(tr('synthesized'),num(f,2))}${metric(tr('measured'),num(measured,2))}</div>
  <p class="hint">${tr('resonanceDeviation',{cents:signed(n.cents,2),position,a4:settingValue(s.p.a4)})}</p>`
  if(!a){$('#peaks').innerHTML=`<small>${tr('calculatingPeaks')}</small>`;return}
  const min=Math.floor(Math.min(...a.curve.map(v=>v.db))/10)*10,max=Math.ceil(Math.max(...a.curve.map(v=>v.db))/10)*10
  graph($('#curve'),[[a.curve.map(v=>[v.f,v.db]),'#315efd']],min,max||1,a.curve.at(-1).f,tr('hz'))
  $('#peaks').innerHTML=`<details><summary>${tr('passivePeaks')}<span></span>${icon('ChevronDown',16)}</summary>
  ${table([tr('mode'),tr('channelHz'),tr('peakHz'),tr('deltaCents'),tr('decibels'),'Q'],a.peaks.map((v,i)=>[i+1,num(v.nominal,2),num(v.frequency,2),signed(v.centsShift),num(v.db),num(v.Q)]))}
  ${a.cutoff?`<p>${tr('cutoff',{frequency:hz(a.cutoff)})}</p>`:''}
  <small>${tr('bendModel',{source:a.source==='cad'?'CAD':tr('geometry')})}</small></details>`
 }
 async function calculate(key){
  const n=s.n
  $('#'+key).innerHTML=`<small>${tr('calculating')}</small>`
  const rev=s.rev,settings=s.audio
  const isCurrent=()=>s.page==='sound'&&rev===s.rev&&n===s.n&&settings===s.audio
  try{
   if(key==='field'){
    const out=await work('fields',{job:'fields',design:s.d,notes:[n],audio:settings})
    if(!isCurrent())return
    fields=out.fields
    renderField(settings.excitation==='impulse'?.012:settings.duration*.45)
   }else{
    const {result:r}=await work('fields',{design:s.d,modes:n.modes,settings:{...settings,fingering:n.fingering,travel:n.travel}},'radiator-worker')
    if(!isCurrent())return
    radiators=r
    renderRadiators()
   }
  }catch(e){if(e.name!=='AbortError'&&isCurrent())$('#'+key).innerHTML=errorText(e)}
 }
 function renderField(time){
  $('#field').innerHTML=fields.map((f,i)=>`<small>${f.drone?tr('drone'):tr('mainChannel')} · ${hz(f.f0)}</small><canvas class="chart" id="field${i}"></canvas>`).join('')+
   row(`${tr('time')} <b id="time"></b>`,range('time',time,0,s.audio.duration,.00001))+
   `<p class="hint">${tr('fieldControlsHint',{pressure:`<b style="color:#315efd">${tr('pressure')}</b>`,flow:`<b style="color:#0e9c88">${tr('flowInSentence')}</b>`})}</p>`
  drawField(time)
 }
 function renderRadiators(){
  const rms=new Intl.NumberFormat(getLanguage(),{maximumSignificantDigits:3})
  const emitters={membrane:tr('membrane'),exit:tr('outlet'),total:tr('total')}
  $('#radiators').innerHTML=table([tr('radiator'),'RMS','H1','H2','H3','H4'],[...radiators.sources,radiators.total].map(v=>[
   emitters[v.kind]||tr('holeNumber',{number:v.hole}),rms.format(v.rms),...v.harmonics.slice(0,4).map(h=>rms.format(h.rms))
  ]))+`<p>${tr('rmsHint')}</p>`
 }
 function drawField(t){
  if(!fields||!$('#time'))return
  $('#time').textContent=num(1000*t,2)+' '+tr('ms')
  fields.forEach((f,i)=>{
   const values=sampleField(f,t)
   graph($('#field'+i),[0,1].map(k=>[f.samples.map(v=>[v.s,values[3*v.i+k]*(1-v.t)+values[3*v.i+k+3]*v.t]),k?'#0e9c88':'#315efd']),-1,1,f.length,tr('mm'))
  })
 }
 function journalPage(){
  const f=journal?.forecast,valid=s.d&&!s.dirty
  let html=`<div class="bar"><h1>${tr('measurements')}</h1>${btn('loadLog','FolderOpen',tr('openLog'),'outline')}${f?btn('saveLog','Download',tr('saveJson'),'primary'):''}</div>`
  if(!f){
   return html+`<div class="box">${title('NotebookPen',tr('prePrintForecast'))}
   <p>${tr('forecastHint')}</p>
   ${valid?`<div class="metrics">${metric(tr('instrument'),esc(s.d.note),'')}${metric(tr('channelLength'),num(s.d.L),tr('mm'))}${metric(tr('holes'),s.d.holes.length,'')}${s.d.slider?metric(tr('slideTravel'),num(s.travel),tr('mm')):''}</div>
   <label>${tr('printConditions')}<input data-key="conditions" type="text" value="${esc(conditions)}" placeholder="${esc(tr('conditionsExample'))}"></label>
   <div class="bar">${btn('freeze','Lock',tr('freezeForecast'),'primary')}</div>`:tr('waitForModel')}</div>
   <div class="box">${title('Mic',tr('afterPrinting'))}<p>${tr('recordingHint')}</p></div>`
  }
  const m=matches(),r=comparePrintCheck(f,journal.takes)
  const diff=[!m.geometry&&tr('changedGeometry'),!m.travel&&tr('changedTravel'),!m.profile&&tr('changedProfile')].filter(Boolean)
  const note=v=>noteName(v,f.project.params.a4).note
  const date=new Date(f.createdAt),language=getLanguage()
  const {columnCount,holes,slider,lengthMm}=f.geometry
  const columns=tr(columnCount===1?'straightSection':'straightSections',{count:columnCount})
  const layout=slider?tr('travel',{travel:num(f.travel)}):tr(holes.length===1?'singleHole':'holeCount',{count:holes.length})
  const summary=tr('forecastSummary',{length:num(lengthMm),columns,layout,conditions:f.conditions||tr('noConditions')})
  const differences=new Intl.ListFormat(language).format(diff)
  const consequence=tr(canTransfer()?'forecastRemains':'transferBlocked')
  const forecastDetails=tr('forecastDetails',{
   instrument:tr(f.project.params.source==='whistle'?'whistle':'membrane'),a4:settingValue(f.project.params.a4),
   source:tr(forecastSources[f.source]),date:date.toLocaleString(language)
  })
  html+=`<div class="box"><div class="bar">${title('Lock',tr('forecastDate',{date:date.toLocaleDateString(language)}))}${btn('newLog','Plus',tr('newForecast'),'outline')}</div>
  <p class="hint">${esc(summary)}</p>
  ${diff.length?`<p class="warning">${tr('forecastDiffers',{differences,consequence})}</p>`:`<p class="notice">${tr('forecastMatches')}</p>`}
  <details><summary>${tr('forecastSettings')}<span></span>${icon('ChevronDown',16)}</summary>
  <p class="hint">${forecastDetails}</p>
  ${table([tr('calibration'),tr('value')],Object.entries(f.project.audio.calibration).map(([k,v])=>[tr(k),settingValue(v)]))}</details>
  ${table([tr('holesOpen'),tr('targetHz'),tr('forecastHz'),tr('measuredHz'),tr('errorCents'),tr('fromClosed'),tr('stepCents'),tr('spreadCents')],r.rows.map(v=>[v.open+' · '+note(v.targetHz),num(v.targetHz,2),num(v.predictedHz,2),num(v.measuredHz,2),signed(v.absoluteCents),signed(v.fromClosedCents),signed(v.stepCents),num(v.spreadCents)]))}
  <p class="hint">${tr('comparisonHint')}</p>
  ${r.takeCount?'<div class="metrics">'+metric(tr('takes'),r.takeCount,'')+metric(tr('meanError'),num(r.summary.absolute.mean),tr('cents'))+metric(tr('maxError'),num(r.summary.absolute.worst),tr('cents'))+metric(tr('maxSpread'),num(r.summary.spread?.worst),tr('cents'))+'</div>':''}</div>
  <div class="box">${title('Mic',tr('postPrintMeasurements'))}
  ${journal.takes.length?table([tr('take'),...r.rows.map(v=>note(v.targetHz)+', '+tr('hz')),tr('conditions'),''],journal.takes.map((v,i)=>[i+1,...v.hz.map(h=>num(h,2)),esc(v.conditions),btn('editTake:'+i,'Pencil','','ghost',tr('editTake'))])):''}
  <div class="bar">${btn('addTake','Plus',tr('enterScale'),'primary')}${btn('record','FileAudio',tr('fromRecording'),'outline')}</div>
  <div id="take"></div><small>${tr('takeHint')}</small></div>`
  if(f.geometry.holes.length)html+=`<div class="box">${title('Settings2',tr('nextPrint'))}
  <p>${tr('nextPrintHint')}</p>
  <div class="bar">${btn('fit','AudioLines',tr('fitProfile'),'outline','',matchReady()?'':'disabled')}${btn('refine','Target',tr('tuneHoles'),'outline','',matchReady()?'':'disabled')}</div>
  <div id="proposal"></div></div>`
  return html
 }
 function render({preserveResults=false}={}){
  if(s.page==='design')return
  const y=lab.scrollTop
  const fieldTime=preserveResults&&fields?lab.querySelector('[data-key="time"]')?.valueAsNumber:null
  const showRadiators=preserveResults&&radiators&&lab.querySelector('#radiators table')
  const showProposal=preserveResults&&proposal&&lab.querySelector('#proposal h3')
  const orderChecked=preserveResults&&lab.querySelector('[data-key="ordered"]')?.checked
  lab.innerHTML='<div class="labwrap">'+(s.page==='sound'?sound():journalPage())+'</div>'
  if(s.page==='sound')analysis()
  if(Number.isFinite(fieldTime)&&$('#field'))renderField(fieldTime)
  if(showRadiators&&$('#radiators'))renderRadiators()
  if(s.page==='journal'&&entry&&$('#take'))drawTake()
  if(orderChecked&&$('[data-key="ordered"]'))$('[data-key="ordered"]').checked=true
  if(showProposal&&$('#proposal'))$('#proposal').innerHTML=proposalView(proposal.kind,proposal.r)
  lab.scrollTop=y
 }
 function invalidate(){
  proposal=fields=radiators=null
  cancel('fit','fields','forecast','recording')
 }
 function setJournal(v){
  journal=v;entry=record=proposal=null;conditions='';revision++
  cancel('fit','recording','forecast');render()
 }
 async function freeze(){
  const rev=s.rev
  if(s.dirty||journal)return
  const {forecast}=await work('forecast',{job:'forecast',design:s.d,audio:s.audio,travel:s.travel,conditions})
  if(rev===s.rev)setJournal(parsePrintCheck(printCheckJSON(forecast)))
 }
 function drawTake(){
  const f=journal.forecast
  $('#take').innerHTML=`<div class="fields"><h3>${tr('takeNumber',{number:entry.index+1})}</h3>
  ${record?`<p class="notice">${tr('recordingSegments',{count:record.notes.length})}</p>
  ${(record.warningDetails??record.warnings).map(x=>'<p class="warning">'+coreText(x)+'</p>').join('')}
  ${table([tr('rowNumber'),tr('startSeconds'),tr('hz'),tr('confidence'),tr('review')],record.notes.map((v,i)=>[i+1,num(v.start),num(v.frequency,2),num(v.confidence*100,0)+'%',coreText(v.warningDetail??v.warning)]))}`:''}
  ${f.rows.map((v,i)=>`<div class="pitchRow"><span><b>${noteName(v.targetHz,f.project.params.a4).note}</b><small>${tr('openCount',{count:i})}</small></span>
   ${record?sel('frag.'+i,entry.ids[i],{'-1':tr('enterManually'),...Object.fromEntries(record.notes.map((_,j)=>[j,tr('fragmentNumber',{number:j+1})]))}):''}
   ${number('take.'+i,entry.hz[i],[.01,25000],'any',tr('hz'),`aria-label="${esc(tr('measurementField',{open:i}))}"`)}
   <small>${tr('predictedFrequency',{frequency:hz(v.predictedHz)})}</small></div>`).join('')}
  <input type="text" data-key="takeNote" aria-label="${esc(tr('takeConditions'))}" value="${esc(entry.conditions)}" placeholder="${esc(tr('takeConditions'))}">
  ${record?toggle('ordered',false,tr('orderChecked')):''}
  <div class="bar">${btn('commitTake','Check',tr('saveTake'),'primary')}${btn('cancelTake','X',tr('cancel'),'outline')}</div></div>`
 }
 function startTake(i=journal.takes.length,rec=null){
  record=rec
  entry={index:i,conditions:journal.takes[i]?.conditions||'',ids:journal.forecast.rows.map((v,j)=>rec?.notes[j]?j:-1),hz:journal.forecast.rows.map((v,j)=>journal.takes[i]?.hz[j]??rec?.notes[j]?.frequency?.toFixed(3)??'')}
  drawTake();$('#take').scrollIntoView({block:'nearest'})
 }
 function commitTake(){
  const hz=entry.hz.map(Number)
  if(hz.some(v=>!Number.isFinite(v)||v<=0))return toast(tr('positiveFrequencies'),true)
  if(record){
   const ids=entry.ids.filter(v=>v>=0)
   if(ids.length!==new Set(ids).size)return toast(tr('duplicateSegment'),true)
   if(!$('[data-key="ordered"]').checked)return toast(tr('checkSegmentOrder'),true)
  }
  const spectra=record&&entry.ids.map((i,j)=>Math.abs(record.notes[i]?.frequency-hz[j])<.001?record.notes[i].spectrum:null)
  const takes=journal.takes.slice()
  takes[entry.index]={hz,conditions:entry.conditions,spectra}
  comparePrintCheck(journal.forecast,takes)
  setJournal({...journal,takes})
  toast(tr('savedTake'))
 }
 async function recording(file){
  const rev=revision
  stop()
  const ctx=new AudioContext()
  try{
   const clip=await ctx.decodeAudioData(await file.arrayBuffer())
   if(rev!==revision||s.page!=='journal')return
   $('#take').innerHTML=`<small>${tr('detectingNotes')}</small>`
   const out=await work('recording',{job:'recording',samples:clip.getChannelData(0),sampleRate:clip.sampleRate})
   if(rev===revision&&s.page==='journal')startTake(undefined,out)
  }finally{await ctx.close()}
 }
 function proposalView(kind,r){
  const fit=kind==='fit'
  const before=fit?r.beforeCents:r.beforeError,after=fit?r.afterCents:r.afterError
  return `<div class="fields"><h3>${tr('proposalHeading',{proposal:tr(fit?'profile':'holeChanges'),before:num(before,2),after:num(after,2)})}</h3>
  ${fit?table([tr('calibration'),tr('current'),tr('proposed')],Object.entries(r.calibration).filter(([k,v])=>v!==s.audio.calibration[k]).map(([k,v])=>[tr(k),settingValue(s.audio.calibration[k]),settingValue(v)]))+
   `<small>${tr('profileFitResult',{error:num(r.heldOutCents),data:tr(r.usedTimbre?'usedSpectrum':'usedFrequencies')})}</small>`:
   table([tr('holesOpen'),tr('beforeHz'),tr('afterHz'),tr('heightBeforeAfter'),tr('diameterBeforeAfter')],r.rows.map((v,i)=>{
    const from=s.d.holes[i-1],to=r.design.holes[i-1]
    return [i,num(v.before,2),num(v.after,2),i?num(from.z,2)+' → '+num(to.z,2):'—',i?num(from.diameter,2)+' → '+num(to.diameter,2):'—']
   }))+(r.limitationDetails??r.limitations).map(value=>'<small>'+coreText(value)+'</small>').join('')}
   ${fit||r.improved?btn('applyProposal','Check',tr(fit?'applyProfile':'applyGeometry'),'primary'):`<p>${tr('noImprovement')}</p>`}
   </div>`
 }
 async function propose(kind){
  if(!matchReady())return
  const rev=revision,project=s.rev,audio=s.audio
  const isCurrent=()=>matchReady()&&project===s.rev&&audio===s.audio&&rev===revision&&s.page==='journal'
  proposal=null
  $('#proposal').innerHTML=`<p class="loading">${tr('calculatingProposal')}</p>`+btn('cancelFit','X',tr('cancel'),'outline')
  try{
   const measuredHz=comparePrintCheck(journal.forecast,journal.takes).rows.map(v=>v.measuredHz)
   const {result:r}=await work('fit',{design:s.d,audio,measuredHz,spectra:journal.takes.at(-1)?.spectra,options:{measuredHz,relative:true}},kind==='fit'?'fit-worker':'tuning-worker')
   if(!isCurrent())return
   proposal={kind,r,project,rev,audio}
   const el=$('#proposal')
   el.innerHTML=proposalView(kind,r);el.scrollIntoView({block:'nearest'})
  }catch(e){if(e.name!=='AbortError'&&isCurrent())$('#proposal').innerHTML=errorText(e)}
 }
 function applyProposal(){
  if(!proposal||!matchReady()||proposal.project!==s.rev||proposal.rev!==revision||proposal.audio!==s.audio)return toast(tr('recalculateProposal'),true)
  const {kind,r}=proposal;proposal=null
  if(kind==='fit')setAudio({calibration:r.calibration})
  else if(r.improved)change({...s.p,...r.params})
 }
 function live(k,el){
  if(!k)return
  if(k==='conditions')conditions=el.value
  if(k==='takeNote'&&entry)entry.conditions=el.value
  if(k.startsWith('take.')&&entry)entry.hz[+k.split('.')[1]]=el.value
  if(k==='time')drawField(+el.value)
 }
 function input(key,v,el){
  const [kind,k]=key.split('.')
  if(kind==='frag'){
   entry.ids[k]=+v
   if(+v>=0)entry.hz[k]=record.notes[+v]?.frequency?.toFixed(3)??''
   drawTake()
  }
  if(!['audio','cal'].includes(kind))return
  if(!el.validity.rangeOverflow&&!el.validity.rangeUnderflow&&Number.isFinite(typeof v==='number'?v:0)){
   if(kind==='cal')setAudio({calibration:{...s.audio.calibration,[k]:+v}})
   else setAudio({[k]:k==='bpm'?+v:v})
  }else{
   const range=(kind==='cal'?physicalCalibrationRanges:audioRanges)[k]
   el.value=kind==='cal'?s.audio.calibration[k]:s.audio[k]
   el.setCustomValidity(tr('allowedRange',{min:settingValue(range[0]),max:settingValue(range[1])}));el.reportValidity();el.setCustomValidity('')
  }
 }
 async function act(k,v){
  if(k==='audioSettings')return audioSettings()
  if(k==='profile')return setAudio({calibration:profiles[+v][1]})
  if(k==='saveProfile')return download('bass-tube-profile.json',calibrationProfileJSON('Bass Tube Studio',s.audio.calibration))
  if(k==='loadProfile')return askFile('.json',async f=>setAudio({calibration:parseCalibrationProfile(await f.text()).calibration}))
  if(k==='field'||k==='radiators')return calculate(k)
  if(k==='freeze')return freeze()
  if(k==='loadLog')return askFile('.json',async f=>setJournal(parsePrintCheck(await f.text())))
  if(k==='saveLog')return download('bass-tube-check.json',printCheckJSON(journal.forecast,journal.takes))
  if(k==='newLog')return dialog(tr('newForecast'),`<p>${tr('newLogHint')}</p>`+btn('saveLog','Download',tr('downloadLog'),'outline')+btn('clearLog','Plus',tr('startLog'),'primary'))
  if(k==='clearLog'){close();return setJournal(null)}
  if(k==='addTake')return startTake()
  if(k==='editTake')return startTake(+v)
  if(k==='record')return askFile('audio/*',recording)
  if(k==='commitTake')return commitTake()
  if(k==='cancelTake'){entry=record=null;return render()}
  if(k==='fit'||k==='refine')return propose(k)
  if(k==='cancelFit'){cancel('fit');proposal=null;$('#proposal').innerHTML='';return}
  if(k==='applyProposal')applyProposal()
 }
 return {render,analysis,act,input,live,invalidate}
}
