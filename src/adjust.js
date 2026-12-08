import {design,limits,foldOffsetLimit} from './design.js';
import {handErgonomics,tuningError,tuningTolerance} from './holes.js';
import {resultParams, zeroTuneHoles} from './ergonomics.js';
// Search nearby alternatives without changing the requested musical notes, scale,
// hole count, source, FDM mode or wall thickness. Never mutate the input.
function outerCandidates(p){return [...new Set([2,-2,4,-4,8,-8,12,-12,16,-16,24,-24].map(delta=>Math.round((p.outer+delta)*10)/10).filter(v=>v>=limits.outer[0]&&v<=limits.outer[1]&&v>2*p.wall+Math.max(2,p.holeDiameter)))];}

function* sliderCandidates(p, candidate) {
 const released = p.placementResolved ? {placementResolved: false, resolvedCount: 0, foldOffsets: []} : {};
 const autoCount = p.count || p.placementResolved ? {...released, count: 0, foldOffsets: []} : {};
 yield* candidate(autoCount);
 if (p.symmetric) yield* candidate({...released, symmetric: false});
 if (p.foldOffsets?.some(offset => offset !== 0)) yield* candidate({...released, foldOffsets: []});
 for (const layout of ['dense', 'square', 'hex']) yield* candidate({...released, layout});
 for (const headReserve of [Math.floor(p.headReserve / 2), 0]) yield* candidate({headReserve});
 if (p.sliderKind === 'u') {
  const pairs = p.sliderPairs || 1;
  for (const sliderPairs of [pairs + 1, pairs + 2].filter(count => count <= limits.sliderPairs[1])) {
   yield* candidate({...released, sliderPairs});
   yield* candidate({...autoCount, sliderPairs});
  }
 }
 for (const layout of ['dense', 'square', 'hex']) {
  yield* candidate({...autoCount, layout});
  if (p.symmetric) {
   yield* candidate({...released, layout, symmetric: false});
   yield* candidate({...autoCount, layout, symmetric: false});
  }
 }
 if (p.headReserve > 0) yield* candidate({...autoCount, headReserve: 0});
 if (p.fdm) {
  const angles = [45, 50, 55, 60].sort((a, b) => Math.abs(a - p.fdmAngle) - Math.abs(b - p.fdmAngle));
  for (const fdmAngle of angles) yield* candidate({...released, fdmAngle});
 }
 for (const outer of outerCandidates(p)) {
  yield* candidate({...released, outer});
  yield* candidate({...autoCount, outer});
 }
 for (const delta of [2, -2, 4, -4]) {
  const radius = Math.max(0, Math.min(limits.radius[1], Math.round((p.radius + delta) * 10) / 10));
  yield* candidate({...released, radius});
 }
}

export function* adjustmentCandidates(p){
 const seen=new Set([JSON.stringify(p)]);
 function* candidate(patch){const next={...p,...patch};const key=JSON.stringify(next);if(seen.has(key))return;seen.add(key);yield next;}
 if (p.sliderSteps) {
  yield* sliderCandidates(p, candidate);
  return;
 }
 if(p.count)yield* candidate({count:0,autoFitFolds:!p.symmetric,...(p.placementResolved?{placementResolved:false,foldOffsets:[],holeOverrides:[]}: {})});
 // Try changes to the bore before spending the budget on numerous angles,
 // hole diameters or bend radii. Keep bed and wall constraints unchanged.
 for(const outer of outerCandidates(p))yield* candidate({outer,autoFitFolds:!p.symmetric,...(p.placementResolved?{placementResolved:false,foldOffsets:[],holeOverrides:[]}:{} )});
 if(p.fdm)for(const fdmAngle of [45,50,55].filter(v=>v<p.fdmAngle))yield* candidate({fdmAngle});
 const diameters=[-1,1,-2,2,-3,3,-4,4].map(delta=>Math.round((p.holeDiameter+delta)*10)/10).filter(v=>v>=limits.holeDiameter[0]&&v<=limits.holeDiameter[1]);
 if(p.holeCount)for(const holeDiameter of diameters)yield* candidate({holeDiameter});
 const radii=[-2,2,-4,4,-8,8].map(delta=>Math.round((p.radius+delta)*10)/10).filter(v=>v>=limits.radius[0]&&v<=limits.radius[1]);
 for(const radius of radii)yield* candidate({radius});
 for(const height of [Math.min(400,p.height+25),Math.min(400,p.height+60),400])yield* candidate({height,count:0});
 for(const delta of [25,60,120])yield* candidate({width:Math.min(350,p.width+delta),depth:Math.min(350,p.depth+delta),height:Math.min(400,p.height+delta),count:0});
 if(p.holeCount)for(const holeDiameter of diameters){yield* candidate({holeDiameter,count:0});yield* candidate({holeDiameter,count:0,height:Math.min(400,p.height+50)});}
 for(const outer of [p.outer-2,p.outer+2,p.outer-4,p.outer+4].filter(v=>v>=limits.outer[0]&&v<=limits.outer[1]))yield* candidate({outer,count:0});
 if(p.fdm&&p.holeCount)for(const holeDiameter of diameters)yield* candidate({fdmAngle:45,holeDiameter,count:0});
 for(const radius of radii)yield* candidate({radius,count:0,height:Math.min(400,p.height+50)});
}
export function changesBetween(before,after){return Object.keys(after).filter(k=>after[k]!==before[k]).map(key=>({key,from:before[key],to:after[key]}));}

function sliderSummary(d) {
 if (!d.slider) return;
 const s = d.slider;
 const partSize = s.printBounds ? [0, 2, 4].map(axis => s.printBounds[axis + 1] - s.printBounds[axis])
  : [2 * s.flangeRadius, 2 * s.flangeRadius, s.tenon + s.flange];
 return {kind: s.kind, partSize};
}

export function adjustmentOptions(p,{maxAttempts=48,maxResults=4,timeLimit=12000,onProgress=()=>{},validate=()=>true}={}){
 const results = [], sliderGeometries = new Set();
 let attempts = 0;
 const start = Date.now();
 for (const next of adjustmentCandidates(p)) {
  if (attempts >= maxAttempts || results.length >= maxResults || Date.now() - start > timeLimit) break;
  attempts++;
  onProgress(attempts, results.length);
  try {
   const d = design(next);
   if (tuningError(d) > tuningTolerance) continue;
   const slider = sliderSummary(d);
   const signature = slider && JSON.stringify([
    d.cols, d.p.outer, d.p.fdmAngle, d.p.fillGaps, d.inlet.toFixed(3),
    d.upperZ.map(z => z.toFixed(3)), d.slider.travel.toFixed(3), d.slider.pairs
   ]);
   if (sliderGeometries.has(signature) || !validate(d)) continue;
   if (signature) sliderGeometries.add(signature);
   results.push({params: next, changes: changesBetween(p, next), summary: {
    note: d.note, frequency: d.frequency, holes: d.holes.length, n: d.n, width: d.w, depth: d.d, height: d.inlet,
    maxCents: d.fingerings?.length ? Math.max(...d.fingerings.map(f => Math.abs(f.cents))) : Math.abs(d.cents),
    slider
   }});
  } catch {}
 }
 return {results, attempts};
}

// The first candidate jointly refines the existing geometry. If the reach
// target is still missed, offset starts can put other columns under the notes.
export function ergonomicOptions(p,{maxAttempts=16,timeLimit=9000,now=()=>Date.now(),onProgress=()=>{},tuneLayout}={}){
 const angles=p.holeSide<0?[-1,0,45,90,135,180,225,270,315]:[p.holeSide,...[-45,45,-90,90,-135,135,180].map(a=>(p.holeSide+a+360)%360)];
 const base=tuneLayout ? {...p,count:tuneLayout.n,
  autoFitFolds:p.autoFitFolds && !p.foldOffsets?.length,
  holeOverrides:tuneLayout.holes.map((h,i)=>p.autoHoleDiameter?p.holeOverrides?.[i]??{}:{diameter:h.diameter,...p.holeOverrides?.[i]})
 } : {...p,placementResolved:false,autoFitFolds:!p.symmetric,autoHoleDiameter:true,
  ...(p.placementResolved?{count:p.count || p.resolvedCount,holeOverrides:[]}: {})};
 const start=now(),seen=new Set();
 let best=null,attempts=0;
 function compare(params,d,unchanged=false){
  const error=tuningError(d);
  if(error>tuningTolerance || !d.holes.length || d.fingerings.some((f,i)=>!Number.isFinite(f.cents) || (i && f.frequency<=d.fingerings[i-1].frequency)))return;
  if(tuneLayout) {
   if(!best || error < best.error-1e-4) best={design:d,error};
   return;
  }
  const {span,penalty}=handErgonomics(d);
  const handScore=penalty+span*.02;
  if(best?.unchanged && handScore+1e-8>=best.handScore) return;
  const score=handScore+error*.05+Math.abs(params.outer-p.outer)*.5+(params.count!==base.count?2:0);
  if(!best||score+1e-8<best.score) {
   const saved=unchanged ? p : resultParams({...params,count:params.count===base.count?p.count:params.count},d);
   best={params:saved,score,handScore,span,error,n:d.n,unchanged};
  }
 }
 function run(patch){
  if(attempts>=maxAttempts||now()-start>timeLimit)return false;
  const params={...base,...patch},key=JSON.stringify(params);
  if(seen.has(key))return true;
  seen.add(key);
  attempts++;
  onProgress(attempts,!!best);
  try { compare(params,design(params,{fitHand:true})); } catch {}
  return true;
 }

 if(tuneLayout) {
  const canAddPair=!p.count && tuneLayout.n+2<=limits.count[1] && !p.foldOffsets?.length
   && !p.holeOverrides?.some(pin=>Object.keys(pin).length);
  const counts=canAddPair ? [tuneLayout.n,tuneLayout.n+2] : [tuneLayout.n];
  const sides=p.holeSide<0 ? angles : [p.holeSide];
  for(const count of counts) {
   for(const holeSide of sides) {
    if(!run({count,holeSide}) || best?.error<0.1)break;
   }
   if(best)break;
  }
  return {best,attempts,elapsed:now()-start};
 }

 try { compare(p,design(p),true); } catch {}
 run({holeSide:angles[0]});
 const recovering=!best;
 if(!best){
  for(const outer of outerCandidates(p)){if(!run({outer,holeSide:angles[0]}))break;if(best)break;}
  if(!best&&p.count)run({count:0,foldOffsets:[],holeSide:angles[0]});
  if(!best&&p.count)for(const outer of outerCandidates(p)){if(!run({outer,count:0,foldOffsets:[],holeSide:angles[0]}))break;if(best)break;}
 }
 const selected=best?.params||base;
 const startOffsets=selected.foldOffsets;
 const shape={outer:selected.outer,count:base.count || selected.count};
 if(!recovering && !p.symmetric && startOffsets.length && best.span>p.handSpan) {
  const n=startOffsets.length;
  for(const delta of [12,-12,24,-24]) {
   for(const pattern of [i=>i%2?1:-1,i=>n===1?1:(2*i/(n-1)-1)]) {
    const foldOffsets=startOffsets.map((v,i)=>Math.max(-foldOffsetLimit,Math.min(foldOffsetLimit,v+delta*pattern(i))));
    if(!run({...shape,foldOffsets,holeSide:angles[0]})||best.span<=p.handSpan)break;
   }
   if(best.span<=p.handSpan)break;
  }
 }
 if(!best||!recovering&&best.span>p.handSpan)for(const angle of angles.slice(1)){
  if(!run({...shape,foldOffsets:startOffsets,holeSide:angle}))break;
  if(best?.span<=p.handSpan)break;
 }
 return {best,attempts,elapsed:now()-start};
}

export function zeroTuneDraft(raw, base, {index=null}={}) {
 const local=zeroTuneHoles(raw,base,{index});
 if(!local || index!==null)return local;
 const previous=tuningError(base);
 const localError=tuningError(local.design);
 if(localError<=tuningTolerance) {
  return {...local,prevError:previous,nextError:localError};
 }

 const blocked={...local,design:base,params:raw,unchanged:true,blocked:'tolerance',prevError:previous,nextError:previous};
 if(raw.placementResolved || base.drone)return blocked;

 const {best,attempts}=ergonomicOptions(raw,{tuneLayout:base,maxAttempts:18,timeLimit:1200});
 if(!best)return {...blocked,attempts};
 const fine=zeroTuneHoles(raw,best.design);
 const tuned=fine && tuningError(fine.design)<=best.error ? fine.design : best.design;
 const params=resultParams(raw,tuned);
 let verified;
 try { verified=design(params); } catch { return {...blocked,attempts}; }
 const error=tuningError(verified);
 if(error>tuningTolerance || !verified.fingerings.every((f,i,notes)=>Number.isFinite(f.cents) && (!i||f.frequency>notes[i-1].frequency))) {
  return {...blocked,attempts};
 }
 return {design:verified,params,prevError:previous,nextError:error,previousCount:base.n,scope:'all',unchanged:false,replanned:true,attempts};
}
