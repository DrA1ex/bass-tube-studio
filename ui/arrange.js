// The editor supplies ergonomic preferences to the unmodified core. Every
// candidate, including the final complete set of pins, goes through design().
import {design,limits} from './core/src/design.js'
import {tuningError,tuningTolerance,planHoles,refineFingerings} from './core/src/holes.js'
import {zeroTuneHoles,solvePlacement,replanCount} from './core/src/ergonomics.js'
import {t} from './i18n.js'
import {serializeCoreError} from './core/src/messages.js'

const pin=({column,z,angle,diameter})=>({column,z,angle,diameter})
const inTune=d=>d&&tuningError(d)<=tuningTolerance&&d.fingerings.every((f,i,a)=>
 Number.isFinite(f.cents)&&(!i||f.frequency>a[i-1].frequency))
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(x,hi))
const arrangementError=(key,values)=>({error:t(key,values),uiMessage:{key,values}})

export function arrange({raw,base,draft,kind,index,valid,count},cache){
 // Reuse only identical core inputs within this drag. Plans with a fixed
 // anchor still get a fresh calculation at each new requested height.
 function calculate(p){
  if(!cache)return design(p)
  const key=JSON.stringify(p)
  if(cache.has(key)){
   const saved=cache.get(key)
   if(saved.error)throw saved.error
   return saved.design
  }
  if(cache.size>=40)cache.delete(cache.keys().next().value)
  try{
   const d=design(p)
   cache.set(key,{design:d})
   return d
  }catch(error){cache.set(key,{error});throw error}
 }
 const n=count??base.n,old=draft.holes
 const manual=old.map((_,i)=>raw.placementResolved?{}:raw.holeOverrides[i]||{})
 const changeCount=n!==base.n
 const fixed=kind==='fold'||raw.symmetric||!!base.drone
 const source={...raw,...draft.tube,count:n,countFromFold:false,placementResolved:false,resolvedCount:0,
  height:limits.height[1],foldOffsets:changeCount?[]:draft.offsets,
  autoFitFolds:!fixed,autoHoleDiameter:true,holeOverrides:manual}
 const desired=old.map((h,i)=>manual[i].column??clamp(h.column+n-base.n,1,n))
 const last=old.length
 const lead=kind==='move'?index:null
 const sameTargets=d=>d.n===n&&d.holes.length===last&&d.fingerings.every((f,i)=>
   Math.abs(f.target-base.fingerings[i].target)<1e-5)&&d.holes.every((h,i)=>
   Object.entries(manual[i]).every(([k,v])=>Math.abs(h[k]-v)<1e-4))
 let best=null,score=Infinity,reason,tooTall
 const tried=new Set()
 function verify(d){
  if(!d||!sameTargets(d)||!inTune(d))return null
  const p={...source,autoFitFolds:!raw.symmetric&&!base.drone,autoHoleDiameter:raw.autoHoleDiameter,
   placementResolved:true,resolvedCount:n,foldOffsets:d.foldOffsets,holeOverrides:d.holes.map(pin)}
  const out=calculate(p)
  return inTune(out)&&sameTargets(out)?out:null
 }
 function consider(d){
  if(!d||!sameTargets(d))return
  if(lead!==null&&d.holes[lead].column!==desired[lead])return
  if(kind==='pair'&&new Set(d.holes.map(h=>h.column)).size!==2)return
  if(!inTune(d)&&tuningError(d)<18&&!base.drone){
   const fine=zeroTuneHoles({...source,autoFitFolds:false},d)
   if(fine&&!fine.unchanged)d=fine.design
  }
  if(!inTune(d))return
  const moved=d.holes.reduce((sum,h,i)=>sum+Math.abs(h.column-desired[i]),0)
  const dist=d.holes.reduce((sum,h,i)=>sum+Math.abs(h.z-old[i].z)*(i===lead?4:.1)
   +Math.abs(h.diameter-old[i].diameter)*.35,0)
  const span=d.handSpan||0
  // Tube choice is deliberate. Prefer a small reach within the requested
  // grouping, then closeness to the gesture and the original dimensions.
  const cost=moved*(kind==='pair'?6:42)+dist+Math.max(0,span-raw.handSpan)*1.5+span*.07
    +Math.max(0,d.inlet+raw.headReserve-raw.height)*.12+tuningError(d)
  if(cost>=score)return
  const checked=verify(d)
  if(checked){best=checked;score=cost}
 }
 function attempt(p){
  const key=JSON.stringify([p.holeOverrides,p.foldOffsets,p.autoHoleDiameter,p.autoFitFolds])
  if(tried.has(key))return
  tried.add(key)
  // Try the preferred printer first. A taller envelope is a fallback,
  // never a reason to discard a tuned route or alter the saved preference.
  if(p.height>raw.height&&kind!=='fold'){
   try{
    const compact=calculate({...p,height:raw.height})
    consider(compact)
    if(inTune(compact)&&best)return
   }catch{}
  }
  try{consider(calculate(p))}catch(e){
   if(e.height?.requiredHeight>limits.height[1]){
    const required=Math.ceil(e.height.requiredHeight*10)/10
    tooTall=arrangementError('arrange.heightLimit',{required,limit:limits.height[1]})
   }
   reason ||= serializeCoreError(e)
  }
 }
 function search(cols,keep=[],opts={}){
  const pins=old.map((h,i)=>{
   const column=cols[i]
   const q=column?{column}:{}
   if(keep.includes(i))q.z=h.z
   if(column===h.column&&opts.angles)q.angle=h.angle
   if(opts.diameters)q.diameter=h.diameter
   return {...q,...manual[i]}
  })
  if(cols.some((c,i)=>c&&pins[i].column!==c))return
  attempt({...source,holeOverrides:pins,foldOffsets:opts.offsets??source.foldOffsets})
 }
 if(manual.some(h=>h.column>n))return arrangementError('arrange.removeLockedTube')
 if(kind==='fold'&&!base.drone&&!raw.symmetric){
  // Let the core check access above a short neighbouring fold, but keep
  // the exact height the user just selected. Try the same tubes first.
  const body=design({...source,autoFitFolds:false,holeCount:0,scale:'major',holeOverrides:[]})
  for(const preserve of [true,false]){
   const pins=manual.map((lock,i)=>preserve?{column:desired[i],...lock}:lock)
   const g={...body,note:base.note,p:{...body.p,scale:raw.scale,customSteps:raw.customSteps,
    holeCount:last,holeOverrides:pins,autoFitFolds:true}}
   try{
    const seed=planHoles(g,{fullModes:false,wideDiameters:true})
    const {result}=refineFingerings(g,seed,()=>g,{fitFolds:false,fullModes:false})
    consider({...g,...result})
    if(best)break
   }catch(e){reason ||= serializeCoreError(e)}
  }
 }
 if(kind==='count'){
  const plan=replanCount(source,n,{details:true})
  if(plan?.design&&!old.length)return {design:plan.design}
  if(plan?.reason)reason={error:plan.reason,messageDetail:plan.reasonDetail}
  if(!old.length){
   attempt(source)
   return tooTall||reason||arrangementError('arrange.noGeometry')
  }
  if(plan?.design)consider(plan.design)
 }
 if(kind==='tune'&&valid){
  const fine=zeroTuneHoles({...source,autoHoleDiameter:false,autoFitFolds:false},valid)
  if(fine&&!fine.unchanged&&inTune(fine.design)){
   const checked=verify(fine.design)
   if(checked)return {design:checked}
  }
  if(inTune(valid))return {unchanged:true}
 }
 const firsts=cols=>cols.map((c,i)=>i===0||c!==cols[i-1]?i:-1).filter(i=>i>=0)
 if(kind==='pair'){
  const split=Math.ceil(last/2)
  const pairs=Array.from({length:n-1},(_,i)=>old.map((_,j)=>i+(j<split?2:1)))
  const gap=c=>c.reduce((sum,k,i)=>sum+Math.abs(desired[i]-k),0)
  pairs.sort((a,b)=>gap(a)-gap(b))
  for(const cols of pairs.slice(0,7)){
   search(cols,firsts(cols))
   search(cols)
   search(cols,[0])
   if(!best||best.handSpan>raw.handSpan)search(cols,[split])
   if(best&&best.handSpan<=raw.handSpan+1)break
  }
 }else{
  const anchor=lead===null?[]:[lead]
  if(lead!==null){
   search(desired,anchor,{angles:true,diameters:true})
   search(desired,anchor)
   search(desired,[...new Set([...firsts(desired),lead])])
  }
  if(kind!=='move')search(desired,[],{angles:true,diameters:true})
  search(desired,[],{angles:true})
  search(desired)
  if(!changeCount&&!fixed){
   search(desired,firsts(desired))
   search(desired,anchor,{offsets:[]})
   search(desired,[],{offsets:[]})
  }
  if(lead!==null&&(!best||Math.abs(best.holes[lead].z-old[lead].z)>4)){
   // The other notes can cross a fold when fixed columns cannot realize
   // this interval. A column lock is still authoritative.
   const free=desired.map((c,i)=>i===lead?c:null)
   search(free,anchor)
   if(!best)search(free)
   if(!best&&!base.drone){
    try{
     const ref=valid||base
     const {column,z,angle}=old[lead]
     const q=solvePlacement({...source,autoHoleDiameter:raw.autoHoleDiameter},{...ref,p:{...ref.p,height:source.height}},lead,{column,z,angle},
       {group:true,nearest:true,full:true})
     if(q&&!q.unchanged)consider(q.design)
    }catch(e){reason ||= serializeCoreError(e)}
   }
  }
  if(!best&&lead===null)search(old.map(()=>null))
  // A buried column in a dense bundle can interrupt the reachable part
  // of the route. Let the core try a longer final pair before giving up.
  if(!best&&!fixed&&n>=5&&kind!=='fold'){
   for(const [prev,end] of [[-60,10],[-40,24],[-40,36],[0,70],[-80,90],[0,120],[0,180],[-15,210],[-80,-30],[35,-75]]){
    const offsets=Array((n-1)/2).fill(0)
    offsets[offsets.length-2]=prev;offsets[offsets.length-1]=end
    search(desired.map((c,i)=>i===lead?c:null),[],{offsets})
    if(best)break
   }
  }
 }
 if(best)return {design:best}
 if(kind==='count')return tooTall||reason||arrangementError('arrange.countFailed')
 if(kind==='pair')return arrangementError('arrange.pairFailed')
 if(kind==='move')return arrangementError('arrange.moveFailed',{note:base.fingerings[lead+1].note,tube:desired[lead],tolerance:tuningTolerance})
 return arrangementError('arrange.noTunedLayout')
}
