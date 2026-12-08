import {t, withLocale, locale} from './i18n.js';
import {prepareField} from './acoustic-field.js';

const milliseconds = Intl.NumberFormat(locale, {minimumFractionDigits: 2, maximumFractionDigits: 2}).format;
const frequencyHz = Intl.NumberFormat(locale, {minimumFractionDigits: 1, maximumFractionDigits: 1}).format;

// Integrate elapsed time piecewise. A speed change affects only future frames.
// The position stays double precision even when the range control rounds it.
export function fieldClock() {
 let position=0, anchor=0, divisor=1;
 const at=now=>position+Math.max(0,now-anchor)/divisor;
 const seek=(t,now)=>{position=t;anchor=now;};
 return {at,seek,rate(value,now){seek(at(now),now);divisor=value;}};
}

function paintRange(input) {
 if (!input || input.type !== 'range') return;
 const min = Number(input.min) || 0, max = Number(input.max) || 100, val = Number(input.value);
 const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
 input.style.setProperty('--pct', `${pct.toFixed(1)}%`);
}

export function createFieldView(getViewer,getAudio,player,captureProbe) {
 const $=id=>document.getElementById(id);
 const panel=$('field-tools'),badge=$('field-badge'),state=$('field-state');
 const toggle=$('field-toggle'),speed=$('pressure-phase-speed'),time=$('field-time'),clock=$('field-clock');
 const probe=$('field-probe'),back=$('field-back'),next=$('field-next'),play=$('field-cycle');
 let sound=null,fields=[],voices=null,frame=0,enabled=!matchMedia('(prefers-reduced-motion: reduce)').matches;
 let cancelWork=null,error='',preparing=false,generation=0;
 let mode='idle',position=0,held=null,heldDesign=null;
 const timer=fieldClock(),wall=()=>performance.now()/1000;
 const now=()=>mode==='live' ? (held ? held.unwrappedElapsed : (player.elapsed??0)) : wall();
 const visible=()=>!!sound && !sound.closest('[hidden]') && getAudio().model==='physical' && !!getViewer();
 const limit=()=>Number(time.max);
 const label=(node,text)=>{if(node.textContent!==text) node.textContent=text;};
 function seek(t,nextMode) {
  mode=nextMode;
  position=t;
  timer.seek(t,now());
 }
 function render(){
  cancelAnimationFrame(frame);
  frame=0;
  const available=visible(),active=available&&enabled;
  panel.hidden=!available;
  badge.hidden=!active;
  toggle.setAttribute('aria-pressed',String(enabled));
  if(!active){getViewer()?.setField(false);return;}
  const live=mode==='live' && !!voices;
  if(live || mode==='review'){
   position=timer.at(now());
   if(live && held) position=held.wrap(position);
   if(position>=limit()){
    position=limit();
    if(!live) mode='paused';
   }
  }
  const showing=!!voices && mode!=='idle';
  const moving=live || mode==='review';
  const impulse=!!voices?.[0].frames;
  time.disabled=back.disabled=next.disabled=!voices || preparing;
  play.hidden=!voices || preparing;
  time.value=String(position);
  paintRange(time);
  label(clock,t('{time} ms', {time: milliseconds(position * 1000)}));
  label(play,moving?t('Ⅱ Pause field'):position>0 && position<limit()?t('▷ Resume'):t('▷ Preview'));
  label(probe,preparing?t('Cancel calculation'):t('▷ Pulse front'));
  badge.dataset.state=live?'live':showing?'inspect':'idle';
  const status=live?t('Playing'):moving?t('Preview'):t('Frame');
  label(state,showing ? status+' · '+(impulse?t('pulse'):t('{frequency} Hz', {frequency: frequencyHz(voices[0].f0)}))+
   (speed.value==='real'?'':' · 1/'+speed.value) : error || (preparing?t('Calculating field'):t('Pressure field · silent')));
  label($('field-help'),t('Speed affects the field display. Try 1/100 speed to inspect the pulse front. You can preview the field silently after playback. The ± buttons move time by 0.1 ms.'));
  getViewer().setField(true,showing ? {voices,time:position} : null);
  if(moving && !document.hidden) frame=requestAnimationFrame(render);
 }
 function stop(){
  generation++;
  cancelWork?.();cancelWork=null;
  fields=[];held=null;heldDesign=null;preparing=false;
  if(mode==='live') seek(0,'idle');
  render();
 }
 function clear(){voices=null;error='';seek(0,'idle');stop();}
 function observe(stage,node){
  sound=node;
  const observer=new MutationObserver(render);
  observer.observe(stage,{attributes:true,subtree:true,attributeFilter:['hidden']});
  render();
 }
 async function prepare(design,traces){
  clear();
  const token=generation;
  preparing=true;render();
  try {
   let result;
   if(traces[0][0].impulsePressure){
    result=await new Promise((resolve,reject)=>{
     const worker=new Worker(withLocale(new URL('./field-worker.js',import.meta.url)),{type:'module'});
     const finish=()=>{worker.terminate();cancelWork=null;};
     cancelWork=()=>{finish();resolve([]);};
     worker.onerror=e=>{finish();reject(Error(e.message));};
     worker.onmessage=({data})=>{finish();data.error?reject(Error(data.error)):resolve(data.fields);};
     worker.postMessage({design,traces});
    });
   } else result=traces.map(group=>group.map(trace=>prepareField(design,trace)));
   if(token!==generation) return false;
   fields=result;
   for(const voice of fields.flat()) voice.level=voice.drone?getAudio().droneLevel:1;
   return true;
  } catch(e) {
   console.warn(t('Could not calculate the field'),e);
   error=t('Field unavailable');
   return false;
  } finally {
   if(token===generation){preparing=false;render();}
  }
 }
 play.onclick=()=>{
  if(!voices) return;
  if(mode==='review'||mode==='live') seek(position,'paused');
  else seek(position>=limit()?0:position,held?'live':'review');
  render();
 };
 probe.onclick=async()=>{
  enabled=true;
  if(preparing){player.stop();clear();return;}
  const traces=[];
  const design=captureProbe(t=>traces.push(t));
  if(!design || !traces.length || !await prepare(design,[traces])) return;
  voices=fields[0];time.max='0.060';
  seek(0,'review');render();
 };
 toggle.onclick=()=>{enabled=!enabled;render();};
 speed.onchange=()=>{timer.rate(Number(speed.value)||1,now());render();};
 time.oninput=()=>{if(voices) seek(Number(time.value),'paused');render();};
 for(const [button,delta] of [[back,-.0001],[next,.0001]]){
  button.onclick=()=>{time.value=String(position+delta);time.oninput();};
 }
 document.addEventListener('visibilitychange',render);
 return {observe,prepare,stop,clear,sync:render,
  held(design,traces,transport){
   if(!traces.length){clear();return;}
   const previous=held && voices?.[0];
   const next=traces.map(trace=>Object.assign(prepareField(design,trace),{level:trace.drone?getAudio().droneLevel:1}));
   // The WebGL volume is keyed by this array. Reuse its spatial grid while
   // tuning the same instrument, replacing only the pressure/valve traces.
   if(previous && heldDesign===design && voices.length===next.length &&
      next.every((v,i)=>v.travel===voices[i].travel && v.drone===voices[i].drone &&
       v.samples.length===voices[i].samples.length)) {
    next.forEach((v,i)=>{voices[i]=v;});
   } else voices=next;
   heldDesign=design;
   held=transport;
   time.max=String(voices[0].phase.length/voices[0].sampleRate);
   if(previous && mode==='paused') seek(Math.min(position,limit()),'paused');
   else if(previous && speed.value!=='real') {
    // Match the displayed phase across a live retune, independent of the
    // faster audio loop. Search one period around the new sustain offset.
    const v=voices[0],target=previous.phase[Math.floor(position*previous.sampleRate)]%1;
    const start=Math.floor(transport.elapsed*v.sampleRate);
    let closest=start,error=Infinity;
    for(let i=start;i<Math.min(v.phase.length,start+Math.ceil(v.sampleRate/v.f0)+2);i++){
     const delta=Math.abs(v.phase[i]%1-target);
     const distance=Math.min(delta,1-delta);
     if(distance<error){closest=i;error=distance;}
    }
    seek(closest/v.sampleRate,'live');
   } else {mode='live';timer.seek(0,0);}
   render();
  },
  cue(next,index){
   held=null;
   if(next){
    voices=fields[index]||null;time.max=String(next.end-next.start);
    mode='live';timer.seek(0,next.start);
   } else if(mode==='live') seek(0,'idle');
   render();
  }
 };
}
