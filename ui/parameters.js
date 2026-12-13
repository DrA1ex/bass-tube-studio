import {t} from './i18n.js'
import {formatCoreMessage} from './core/src/messages.js'
import {heightInfo} from './common.js'
import {limits} from './core/src/design.js'
import {instrumentMode,chosenStraightCount} from './core/src/instrument-mode.js'
import {whistleReport} from './core/src/whistle.js'
import {btn,esc,num,icon,sel,seg,row,number,toggle} from './common.js'

export const parameterLabels=()=>({
 outer:t('parameters.outer'),wall:t('parameters.wall'),count:t('parameters.straightSections'),module:t('parameters.socketDiameter'),seat:t('parameters.fit'),seatLength:t('parameters.insertionLength'),transition:t('parameters.transition'),radius:t('parameters.bendRadius'),gap:t('parameters.tubeGap'),floor:t('parameters.baseThickness'),headReserve:t('parameters.headAllowance'),extrusionWidth:t('parameters.extrusionWidth'),fdmAngle:t('parameters.overhangAngle'),width:t('parameters.width'),depth:t('parameters.depth'),height:t('parameters.height'),
 handSpan:t('parameters.fingerSpan'),holeDiameter:t('parameters.holeDiameter'),holeSide:t('parameters.layoutAngle'),fingerClearance:t('parameters.fingerClearance'),layout:t('parameters.layout'),foldOffsets:t('parameters.bendOffsets'),holeOverrides:t('parameters.coordinates'),autoFitFolds:t('parameters.bendHeights'),placementResolved:t('parameters.locks'),autoHoleDiameter:t('parameters.autoDiameter'),symmetric:t('parameters.symmetry'),
 sliderSteps:t('parameters.semitones'),sliderClearance:t('parameters.sliderClearance'),sliderPairs:t('parameters.bendPairs'),sliderKind:t('parameters.mechanism'),
 headChamberGap:t('parameters.chamberGap'),headChamberHeight:t('parameters.chamberHeight'),headBlowAngle:t('parameters.inletAngle'),headBlowLength:t('parameters.inletLength'),headSocketClearance:t('parameters.socketClearance'),headMembraneClearance:t('parameters.membraneClearance'),headCapHeight:t('parameters.capHeight'),
 whistlePressure:t('parameters.pressure'),whistleFlue:t('parameters.flueHeight'),whistleWidth:t('parameters.flueWidth'),whistleWindway:t('parameters.windway'),whistleWindow:t('parameters.window'),whistleEdge:t('parameters.edge'),whistleOffset:t('parameters.offset'),whistleAzimuth:t('parameters.azimuth'),whistleClearance:t('parameters.socketClearance'),whistleMouthCorrection:t('parameters.windowCorrection'),
 speed:t('parameters.speedOfSound'),a4:t('parameters.a4'),headCorrection:t('parameters.head'),bendCorrection:t('parameters.bend'),endCorrection:t('parameters.endCorrection'),length:t('parameters.boreLength')
})
const scaleLabels=()=>({major:t('parameters.major'),natural_minor:t('parameters.naturalMinor'),melodic_minor:t('parameters.melodicMinor'),harmonic_minor:t('parameters.harmonicMinor'),pentatonic:t('parameters.pentatonic'),major_pentatonic:t('parameters.majorPentatonic'),dorian:t('parameters.dorian'),phrygian:t('parameters.phrygian'),lydian:t('parameters.lydian'),mixolydian:t('parameters.mixolydian'),blues:t('parameters.blues'),chromatic:t('parameters.chromatic'),custom:t('parameters.custom')})
export const layoutLabels=()=>({dense:t('parameters.dense'),square:t('parameters.square'),hex:t('parameters.hex'),legacy:t('parameters.classic')})
const counts=Object.fromEntries(Array.from({length:19},(_,i)=>[i*2+1,i*2+1]))
const notes=Object.fromEntries(Array.from({length:89},(_,i)=>{const a=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][i%12]+Math.floor(i/12);return [a,a]}))
const noteList=v=>Object.hasOwn(notes,v)?notes:{[v]:v,...notes}
export const opened=new Set(['instrument','geometry'])
function section(id,glyph,name,inside,meta=''){
 return `<details data-section="${id}" ${opened.has(id)?'open':''}><summary>${icon(glyph)}${name}<span>${meta}</span>${icon('ChevronDown',16)}</summary><div class="fields">${inside}</div></details>`
}
export function parameters(state){
 const {p,d,dirty,name}=state,wh=p.source==='whistle',kind=instrumentMode(p),slider=kind==='slider'
 const labels=parameterLabels()
 const ready=d&&!dirty
 const field=(k,step=.1,unit=t('units.mmLabel'),help)=>row(labels[k],number(k,p[k],limits[k],step,unit),help)
 const drop=(label,k,list)=>row(label,sel(k,p[k],list))
 const count=chosenStraightCount(p)
 let source=seg('source',p.source,{membrane:[t('parameters.membrane'),'AudioLines'],whistle:[t('parameters.whistle'),'Wind']})
 if(wh)source+=drop(t('parameters.head'),'whistleHead',{side:t('parameters.side'),axial:t('parameters.axial')})+drop(t('parameters.outlet'),'termination',{open:t('parameters.open'),stopped:t('parameters.stopped')})
 else source+=row(t('parameters.configuration'),sel('kind',kind,{melody:t('parameters.melody'),drone:t('parameters.drone'),slider:t('parameters.slider')}))
 const tune=slider?t('parameters.rootNote'):sel('mode',p.mode,{note:t('parameters.rootNote'),length:t('parameters.boreLength')},`aria-label="${t('parameters.mode')}"`)
 source+=`<div class="row target"><span>${tune}</span>${p.mode==='note'?sel('note',p.note,noteList(p.note),`aria-label="${t('parameters.rootNote')}"`):number('length',p.length,limits.length,.1)}</div>`
 if(kind==='drone')source+=drop(t('parameters.droneNote'),'droneNote',noteList(p.droneNote))+drop(t('parameters.droneLayout'),'droneLayout',{side:t('parameters.alongside'),interleaved:t('parameters.interleaved')})
 if(slider)source+=drop(t('parameters.mechanism'),'sliderKind',{end:t('parameters.telescopingEnd'),u:t('parameters.uBend'),uu:t('parameters.twoBends'),uauto:t('parameters.allBends')})+
  (p.sliderKind==='u'?field('sliderPairs',1,''):'')+field('sliderSteps',1,'')+field('sliderClearance',.05)
 else{
  source+=drop(t('parameters.scale'),'scale',scaleLabels())
  if(p.scale==='custom'){
   source+='<p class="hint">'+t('parameters.customHelp')+'</p><div class="intervals">'+Array.from({length:24},(_,i)=>btn('interval:'+(i+1),'',String(i+1),p.customSteps.includes(i+1)?'on':'')).join('')+'</div>'
  }
  source+=`<div class="row"><span>${t('parameters.holes')}</span><div class="stepper">${btn('holes:-1','Minus','','',t('parameters.removeHole'),!p.holeCount?'disabled':'')}<b>${p.holeCount}</b>${btn('holes:1','Plus','','',t('parameters.addHole'),p.holeCount===8?'disabled':'')}</div></div>`
 }
 let geometry=field('outer')+field('wall')+row(t('parameters.straightSections'),sel('count',count,{...counts,0:ready?t('parameters.autoCount',{count:d.n}):t('parameters.auto')}))+drop(t('parameters.layout'),'layout',layoutLabels())
 geometry+=`<details class="sub"><summary>${t('parameters.bendsAndGaps')} ${icon('ChevronDown',14)}</summary><div class="fields">${field('gap')+field('radius')+toggle('fillGaps',p.fillGaps,t('parameters.fillGaps'))+toggle('symmetric',p.symmetric,t('parameters.symmetric'))}`
 if(!p.symmetric&&!p.droneNote){
  geometry+=toggle('autoFitFolds',p.autoFitFolds,t('parameters.autoHeights'))
  if(ready&&d.upperZ.length)geometry+='<p class="hint">'+t('parameters.bendHelp')+'</p>'+d.upperZ.map((z,i)=>row(t('parameters.bendNumber',{number:i+1}),number('fold.'+i,+z.toFixed(2),[0,400],.1))).join('')
 }
 if(ready&&p.symmetric&&!p.droneNote&&!p.sliderSteps)geometry+=row(t('parameters.bodyHeight'),number('symHeight',+d.inlet.toFixed(1),[40,400]))
 geometry+='</div></details>'
 if(p.placementResolved||p.foldOffsets.length)geometry+=btn('release','RefreshCw',t('parameters.recalculate'),'outline wide')
 let holes=field('holeDiameter')+toggle('autoHoleDiameter',p.autoHoleDiameter,t('parameters.autoHoleDiameters'))+field('handSpan',1)+field('fingerClearance')+field('holeSide',1,'°')+'<p class="hint">'+t('parameters.angleHelp')+'</p>'
 if(ready&&d.holes.length){
  holes+='<div class="infoLine">'+t('parameters.modelSpan',{span:t('units.mm',{value:num(d.handSpan)})})+'</div>'
  holes+=(d.holeWarningDetails??d.holeWarnings).map(m=>'<p class="warning">'+esc(formatCoreMessage(m))+'</p>').join('')
  holes+=d.holes.map((h,i)=>`<button class="editHole" data-do="edit:${i}">${icon((!p.placementResolved&&Object.keys(p.holeOverrides[i]||{}).length)?'Lock':'CircleDot',16)}<b>${esc(d.fingerings[i+1].note)}</b><span>#${h.column} · Z ${num(h.z)} · Ø ${num(h.diameter)}</span>${icon('Pencil',15)}</button>`).join('')
  holes+=btn('ergonomic','Hand',t('parameters.fitHand'),'outline wide')+btn('zero','Target',t('parameters.refineTuning'),'outline wide')
 }
 const z=ready&&heightInfo(d,p)
 const printer=(z?.over?'<p class="warning">'+z.detail+' '+t('parameters.heightWarning')+'</p>':'')+field('width',1)+field('depth',1)+field('height',1,t('units.mmLabel'),t('parameters.heightHelp'))+field('headReserve',1)+field('floor')+field('extrusionWidth',.05)+toggle('fdm',p.fdm,t('parameters.fdm'))+(p.fdm?field('fdmAngle',1,'°'):'')
 let head=field('module',.01)+field('seat',.01)+field('seatLength')+field('transition')+
 (wh?(p.whistleHead==='side'?drop(t('parameters.cover'),'whistleCover',{separate:t('parameters.separate'),integrated:t('parameters.integrated')}):'')+field('whistlePressure',10,t('units.paLabel'))+['whistleFlue','whistleWidth','whistleWindway','whistleWindow','whistleEdge','whistleOffset','whistleClearance'].map(k=>field(k,.01)).join('')+(p.whistleHead==='axial'?field('whistleAzimuth',1,'°'):''):
 ['headChamberGap','headChamberHeight','headBlowLength','headSocketClearance','headMembraneClearance','headCapHeight'].map(k=>field(k,.05)).join('')+field('headBlowAngle',1,'°'))
 if(wh&&ready){
  const report=whistleReport(d.p,d.frequency)
  head+='<p class="notice">'+t('parameters.whistleReport',{flue:t('units.mm',{value:num(d.p.whistle.flue)}),flow:t('units.flow',{value:num(report.flow)}),pressure:t('units.pa',{value:report.workingPressure.map(v=>num(v,0)).join('–')})})+'</p>'+report.warnings.map(x=>'<p class="warning">'+esc(x)+'</p>').join('')
 }
 return `<div class="project"><button data-do="projects" title="${t('parameters.projectMenu')}"><span>${esc(name)}</span>${icon('ChevronDown',16)}</button><div>${btn('undo','Undo2','','ghost',t('parameters.undo'),state.undo?'':'disabled')}${btn('redo','Redo2','','ghost',t('parameters.redo'),state.redo?'':'disabled')}${btn('hideSide','X','','ghost drawerClose',t('parameters.closeParameters'))}</div></div>`+
 section('instrument','SlidersHorizontal',t('parameters.instrument'),source)+section('geometry','Box',t('parameters.geometry'),geometry)+
 (!slider&&p.holeCount?section('holes','CircleDot',t('parameters.holes'),holes,ready&&d.holeWarnings.length?icon('TriangleAlert',15):''):'')+
 section('printer','Printer',t('parameters.printer'),printer,z?.over?icon('TriangleAlert',15):'')+section('head',wh?'Wind':'Component',wh?t('parameters.whistleHead'):t('parameters.mouthpiece'),head+'<p class="hint">'+t('parameters.autoFitHelp')+'</p>')+
 section('tuning','Activity',t('parameters.tuning'),field('a4',1,t('units.hzLabel'))+field('speed',1,t('units.speedLabel'))+(wh?field('whistleMouthCorrection'):field('headCorrection'))+field('bendCorrection',.01)+field('endCorrection',.01,''))+
 `<div class="sidefoot">${btn('projects','FolderOpen',t('parameters.projects'),'quiet')}${btn('help','CircleHelp','','ghost',t('parameters.help'))}</div>`
}
export function editHole({p,d},i){
 const h=d.holes[i],pin=p.placementResolved?{}:p.holeOverrides[i]||{}
 return `<p class="hint">${t('parameters.editHelp')}</p>
 <div class="fields">
 ${row(t('parameters.straight'),number('h.column',h.column,[1,d.n],1,''))}${row(t('parameters.height'),number('h.z',+h.z.toFixed(4),[0,400],.1))}${row(t('parameters.angle'),number('h.angle',h.angle,[0,359.99],1,'°'))}
 ${btn('moveHole','Move',t('parameters.fitPosition'),'outline')}${row(t('parameters.diameter'),number('h.diameter',+h.diameter.toFixed(4),limits.holeDiameter,.1))}
 ${btn('resizeHole','Scaling',t('parameters.fitDiameter'),'outline')}${toggle('h.group',true,t('parameters.moveOtherHoles'))}
 <h3>${t('parameters.manualLocks')}</h3><div class="pair">${Object.entries({column:t('parameters.straight'),z:t('parameters.heightShort'),angle:t('parameters.angle'),diameter:t('parameters.diameter')}).map(([k,v])=>toggle('pin.'+k,pin[k]!=null,v)).join('')}</div>
 ${btn('lockHole','Lock',t('parameters.applyLocks'),'primary')}</div>`
}
