import {setLanguage} from './i18n.js'
import {arrange} from './arrange.js'
import {makeSequence} from './core/src/playback.js'
import {analyzePhysicalImpedance} from './core/src/physical-audio.js'
import {prepareField} from './core/src/acoustic-field.js'
import {analyzeRecording} from './core/src/recording-pitch.js'
import {sliderMesh} from './core/src/slider.js'
import {stl} from './core/src/mesh.js'
import {freezePrintForecast} from './core/src/print-check.js'
let lastGesture,plans
self.onmessage=({data})=>{
 try{
  setLanguage(data.language)
  const {job,design:d,notes,audio,sequence}=data
  if(job==='arrange'){
   if(data.batch!==lastGesture){
    lastGesture=data.batch
    plans=new Map()
   }
   postMessage(arrange(data,plans))
  }else if(job==='pcm'){
   const options={sequence,bpm:audio.bpm}
   const groups=[]
   const onField=trace=>{
    if(!trace.drone)groups.push([])
    groups.at(-1).push(prepareField(d,trace))
   }
   const capture=data.visual&&audio.model==='physical'
   const clip=makeSequence(d,notes,capture?{...audio,onField}:audio,options)
   if(data.visual){
    if(!capture)makeSequence(d,notes,{...audio,model:'physical',onField},options)
    clip.groups=groups
   }
   const transfers=new Set([clip.data.buffer])
   function buffers(v){
    if(ArrayBuffer.isView(v))transfers.add(v.buffer)
    else if(v&&typeof v==='object')for(const [key,child] of Object.entries(v))if(key!=='samples')buffers(child)
   }
   buffers(groups)
   postMessage(clip,[...transfers])
  }else if(job==='analysis'){
   const n=notes[0]
   const {curve,peaks,soundingFrequency,cutoff,model}=analyzePhysicalImpedance(d,n.modes,{...audio,travel:n.travel,fingering:n.fingering,points:440})
   postMessage({curve,peaks,soundingFrequency,cutoff,source:model.bend3dSource})
  }else if(job==='fields'){
   const fields=[]
   makeSequence(d,notes,{...audio,model:'physical',onField:trace=>fields.push(prepareField(d,trace))})
   postMessage({fields})
  }else if(job==='forecast'){
   postMessage({forecast:freezePrintForecast(data)})
  }else if(job==='recording'){
   postMessage(analyzeRecording(data.samples,data.sampleRate))
  }else if(job==='end'){
   const positions=sliderMesh(d.slider),buffer=stl(positions)
   postMessage({buffer,triangles:positions.length/9},[buffer])
  }
 }catch(e){postMessage({error:e.message,messageDetail:e.messageDetail})}
}
