import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {defaults,design} from './core/src/design.js'
import {projectJSON,readAudio,readProject,allowedQuality} from './core/src/project.js'
import {mesh,stl} from './core/src/mesh.js'
import {playableNotes,makeSequence} from './core/src/playback.js'
import {wav} from './core/src/audio.js'
import {freezePrintForecast,matchPrintForecast,printCheckJSON,parsePrintCheck,comparePrintCheck} from './core/src/print-check.js'
import {replanFoldHeight} from './core/src/ergonomics.js'
import {analyzePhysicalImpedance} from './core/src/physical-audio.js'
import {sampleField,prepareField} from './core/src/acoustic-field.js'

const raw={...defaults,holeCount:4,handSpan:120}
const first=design(raw),audio=readAudio()
assert.equal(playableNotes(first).length,5)
const next=design({...raw,note:'D2'})
assert.notEqual(first.L,next.L)
assert.notEqual(first.frequency,next.frequency)
function checkGeometry(d){
 const m=mesh(d,.8,{refine:false,smooth:true})
 assert(m.triangles>0&&m.positions.length===m.normals.length)
 const b=stl(m.positions)
 assert.equal(b.byteLength,84+50*m.triangles)
 return m.triangles
}
assert.notEqual(checkGeometry(first),checkGeometry(next))
assert.deepEqual(allowedQuality(.4,[.05,.1,.2,.3,.4,.5]),[.1,.2,.3])
function checkSound(d,model='physical'){
 const notes=playableNotes(d)
 const {data,sampleRate,cues}=makeSequence(d,notes,{...audio,model},{sequence:true,bpm:90})
 assert.equal(cues.length,notes.length)
 assert(data.every(Number.isFinite)&&data.some(x=>x!==0))
 const file=wav(data,sampleRate)
 assert.equal(file.byteLength,44+2*data.length)
 return data
}
assert.notDeepEqual(checkSound(first),checkSound(next))
checkSound(first,'simple')
const folded=replanFoldHeight(raw,first,0,179)
assert(folded.params.foldOffsets.some(x=>x!==0))
const tunedAudio=readAudio({...audio,calibration:{...audio.calibration,pitchCents:7}})
const loaded=readProject(JSON.parse(projectJSON(folded.params,tunedAudio)))
const d=design(loaded.params)
assert.deepEqual(loaded.audio,tunedAudio)
assert.deepEqual(d.foldOffsets,folded.design.foldOffsets)
for(const [i,h] of d.holes.entries())for(const k of ['column','z','angle','diameter'])assert.equal(h[k],folded.design.holes[i][k])
assert.throws(()=>readProject({version:2,params:raw}))
assert.throws(()=>design({...raw,height:40}))
assert.throws(()=>design({...raw,sliderSteps:2}))
assert.throws(()=>design({...raw,droneNote:'G2',source:'whistle'}))
const f=freezePrintForecast({design:d,audio:tunedAudio,conditions:'Control'})
assert(Object.isFrozen(f.rows[0]))
for(const r of f.rows){
 const hz=analyzePhysicalImpedance(d,[d.fingerings[r.open].modes[0]],{fingering:r.open,calibration:tunedAudio.calibration,points:2}).soundingFrequency
 assert.equal(r.predictedHz,hz)
}
const takes=[0,12].map(offset=>({conditions:'Control',hz:f.rows.map((v,i)=>v.predictedHz*2**((offset+i*2)/1200))}))
const journal=parsePrintCheck(printCheckJSON(f,takes))
assert.deepEqual(journal,{forecast:f,takes})
assert.throws(()=>parsePrintCheck(printCheckJSON(f,takes).replace('"version": 1','"version": 5')))
assert.throws(()=>comparePrintCheck(f,[{hz:[1]}]))
const result=comparePrintCheck(journal.forecast,journal.takes)
for(const [i,v] of result.rows.entries()){
 assert(Math.abs(v.absoluteCents-(6+2*i))<1e-8)
 assert(Math.abs(v.spreadCents-12)<1e-8)
 if(i){assert(Math.abs(v.fromClosedCents-2*i)<1e-8);assert(Math.abs(v.stepCents-2)<1e-8)}
}
assert.deepEqual(matchPrintForecast(f,{design:d,audio:tunedAudio}),{geometry:true,travel:true,profile:true})
assert(!matchPrintForecast(f,{design:next,audio:tunedAudio}).geometry)
assert(!matchPrintForecast(f,{design:d,audio}).profile)
console.log('PASS · Design, meshes, sound, projects, constraints, profiles, errors, and two measurement scales')
for(const [name,count] of [['C1-19-4-fdm',5],['C2-U-auto-6',7],['C2-G2-interleaved',4],['whistle-side-open',1]]){
 const x=readProject(JSON.parse(await readFile('./core/examples/'+name+'.json','utf8')))
 const d=design(x.params),notes=playableNotes(d)
 assert.equal(notes.length,count)
 checkSound(d)
 const fields=[]
 makeSequence(d,[notes[0]],{...x.audio,onField:t=>fields.push(prepareField(d,t))})
 assert.equal(fields.length,d.drone?2:1)
 for(const field of fields)assert(sampleField(field,.3).some(x=>Number.isFinite(x)&&x!==0))
 const frozen=freezePrintForecast({design:d,audio:x.audio,travel:0})
 const restored=parsePrintCheck(printCheckJSON(frozen)).forecast
 assert(matchPrintForecast(restored,{design:d,audio:x.audio,travel:0}).geometry)
 if(d.slider)assert(!matchPrintForecast(restored,{design:d,audio:x.audio,travel:d.slider.travel}).travel)
 console.log('PASS ·',name,notes.map(n=>n.note).join(' '))
}

for(const excitation of ['sustain','impulse']){
 const opts={...audio,duration:.35,excitation}
 const notes=playableNotes(first).slice(0,2)
 const plain=makeSequence(first,notes,opts,{sequence:true})
 const fields=[]
 const withField=makeSequence(first,notes,{...opts,onField:t=>fields.push(prepareField(first,t))},{sequence:true})
 assert.deepEqual(withField.data,plain.data)
 assert.equal(fields.length,notes.length)
 fields.forEach((v,i)=>{
  assert.equal(v.fingering,i)
  assert(sampleField(v,.006).every(Number.isFinite))
  assert(v.samples.every(p=>Number.isFinite(p.z)&&p.i<v.count-1))
 })
}
console.log('PASS · Field calculation preserves PCM for sustained and impulse excitation')
