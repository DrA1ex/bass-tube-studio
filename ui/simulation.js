import {$,btn,sel,range,num,work,cancel,esc} from './common.js'
import {t} from './i18n.js'
import {formatCoreMessage} from './core/src/messages.js'

export function simulation(s,scene){
 let generation=0,frame,cache=null,starting=false,startedAt=0,initialTime=0,time=0,voices=null,component=0,speed=50,active=false,duration=0,fieldNote='',error='',muted=false
 const host=$('#simulation')
 let live=null,liveScale=false
 function visible(){return s.page==='design'&&s.view==='sound3d'&&!s.dirty}
 function dispose(){
  ++generation;live=null;cancel('visual','liveScale');cancelAnimationFrame(frame)
  frame=null;cache=null;voices=null;active=starting=false;error=''
  scene?.field(null);host.hidden=true
 }
 function controls(){
  if(!visible()){host.hidden=true;return}
  host.hidden=false
  const label=s.audio.model==='simple'?'sim.physicalField':component?'sim.relativeAirflow':'sim.relativePressure'
  host.innerHTML=`<div class="simLabel"><b>${esc(fieldNote||s.n.note)}</b><span>−</span><i></i><span>+</span><small>${t(label)}</small></div>
  <div class="simTools">
  ${btn('simulate',frame?'Pause':'Play','','',t(frame?'sim.pauseField':'sim.playField'),!voices||active?'disabled':'')}
  ${btn('simPlay',active?'Square':'Volume2','','simSound',t(active?'sim.stopAudio':'sim.playNote'))}
  ${sel('signal',component,{0:t('lab.pressure'),1:t('sim.airflow')},`aria-label="${esc(t('sim.fieldQuantity'))}"`)}
  ${range('instant',time,0,duration||1,.00001,`aria-label="${esc(t('sim.timePosition'))}" ${!voices||active?'disabled':''}`)}
  <output id="fieldMs"></output>
  ${sel('slow',speed,{1:'1×',10:'1/10×',50:'1/50×',100:'1/100×',500:'1/500×'},`aria-label="${esc(t('sim.playbackSpeed'))}"`)}
  </div>`
  readout()
 }
 function readout(){
  if(!$('#fieldMs'))return
  const el=host.querySelector('[data-key="instant"]')
  el.max=duration||1;el.value=time;el.style.setProperty('--pct',(100*time/(duration||1))+'%')
  $('#fieldMs').textContent=error?t('sim.error'):(active?!live.groups:starting)?t('lab.calculating'):muted?t('sim.silent'):num(1000*time,1)+' '+t('lab.ms')
  $('#fieldMs').title=error?formatCoreMessage(error.messageDetail??error.message):''
  $('.simLabel b').textContent=fieldNote||s.n.note
 }
 function paint(t){
  if(!visible()||!voices)return
  time=Math.max(0,Math.min(duration,t))
  scene?.field(voices,time,component)
  readout()
 }
 function still(){
  if(!visible()||!cache||active)return
  voices=cache.groups[0];duration=cache.cues[0].end;fieldNote=s.n.note
  time=s.audio.excitation==='impulse'?.005:duration*.34
  muted=!s.audio.volume;controls();paint(time)
 }
 async function load(clip,sequence){
  dispose()
  if(!visible())return
  const n=s.n,id=generation
  time=duration=0;fieldNote=n.note;starting=true;muted=false
  if(clip)start(clip,sequence);else controls()
  try{
   const result=await work('visual',{job:'pcm',design:s.d,notes:[n],audio:s.audio,visual:true})
   if(id!==generation)return
   cache=result;starting=false
   if(live&&!live.groups&&live.cues.length===1&&!liveScale)live.groups=cache.groups
   still()
  }catch(e){
   if(id!==generation||e.name==='AbortError')return
   starting=false;error=e;readout()
  }
 }
 function toggle(){
  if(active||!voices)return
  if(frame){cancelAnimationFrame(frame);frame=null;controls();return}
  initialTime=time;startedAt=performance.now()
  function tick(now){
   if(!visible())return
   const elapsed=(now-startedAt)/1000/speed
   paint((initialTime+elapsed)%duration)
   frame=requestAnimationFrame(tick)
  }
  frame=requestAnimationFrame(tick);controls()
 }
 function input(k,v){
  if(k==='instant'){if(frame)toggle();paint(v)}
  if(k==='signal'){component=+v;controls();paint(time)}
  if(k==='slow'){speed=+v;initialTime=time;startedAt=performance.now()}
 }
 // A view change can happen halfway through a sound. Only attach field
 // data to the existing clip, leaving its Web Audio source and clock alone.
 async function start(clip,sequence){
  if(!visible())return
  if(frame)toggle()
  live=clip;liveScale=sequence;active=true;controls()
  if(clip.groups)return
  if(!sequence){
   if(cache)clip.groups=cache.groups
   return
  }
  try{
   const result=await work('liveScale',{job:'pcm',design:s.d,notes:s.notes,audio:s.audio,sequence:true,visual:true})
   if(live===clip)clip.groups=result.groups
  }catch(e){
   if(live===clip&&e.name!=='AbortError'){error=e;readout()}
  }
 }
 function end(){
  if(!active)return
  cancel('liveScale');live=null;active=false;
  if(cache)still()
  else{voices=null;controls()}
 }
 function update(clip,elapsed,notes){
  if(!visible()||!active||!clip?.groups)return
  const idx=clip.cues.findIndex(c=>elapsed>=c.start&&elapsed<c.end)
  if(idx<0){if(voices)paint(0);return}
  const cue=clip.cues[idx]
  voices=clip.groups[idx];duration=cue.end-cue.start;fieldNote=notes[idx].note;muted=!s.audio.volume
  // The visual clock runs independently of the unmodified audio clock.
  // For slow sustained playback show a window after the initial attack.
  const offset=speed===1||s.audio.excitation==='impulse'?0:duration*.24
  paint(offset+(elapsed-cue.start)/speed)
 }
 return {dispose,load,toggle,controls,start,end,update,input,clip:()=>cache,pause:()=>{if(frame)toggle()}}
}
