import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Worker} from 'node:worker_threads';
import {planeFor,cameraDirection,retainedIndex} from '../src/view-state.js';
import {adjustmentCandidates,adjustmentOptions} from '../src/adjust.js';
import {design,defaults} from '../src/design.js';
import {playableNotes} from '../src/playback.js';
test('cut planes span all three model dimensions including extended slider',()=>{
 const bounds=[-20,80,-30,10,-22,180];
 for(const [normal,min,max] of [[[1,0,0],-20,80],[[0,1,0],-30,10],[[0,0,1],-22,180]]){
  assert.equal(planeFor(bounds,normal,0).offset,min);assert.equal(planeFor(bounds,normal,1).offset,max);assert.equal(planeFor(bounds,normal,.25).offset,min+.25*(max-min));
  const flipped=planeFor(bounds,normal,.25,true);assert.equal(flipped.offset,-(min+.25*(max-min)));assert.ok(flipped.normal.every((x,i)=>x===-normal[i]));
 }
 const dir=cameraDirection(Math.PI/4,.2);assert.ok(Math.abs(Math.hypot(...dir)-1)<1e-12);const cornerValues=[];for(const x of bounds.slice(0,2))for(const y of bounds.slice(2,4))for(const z of bounds.slice(4,6))cornerValues.push(x*dir[0]+y*dir[1]+z*dir[2]);assert.ok(Math.abs(planeFor(bounds,dir,1).offset-Math.max(...cornerValues))<1e-10);
});
test('ordinal selection survives transposition and clamps when notes disappear',()=>{
 const a=playableNotes(design({...defaults,holeCount:3})),b=playableNotes(design({...defaults,note:'D2',holeCount:3}));assert.equal(a[2].note,'E2');assert.equal(b[retainedIndex(2,b.length)].note,'F#2');assert.equal(retainedIndex(8,3),2);assert.equal(retainedIndex(4,1),0);
});
test('adjustment keeps eight requested holes and validates candidate designs',()=>{
 const p={...defaults,holeCount:8,count:5};assert.throws(()=>design(p));const snapshot=JSON.stringify(p),r=adjustmentOptions(p,{maxResults:2});assert.ok(r.results.length>0);assert.equal(JSON.stringify(p),snapshot);
 for(const item of r.results){const d=design(item.params);assert.equal(d.holes.length,8);for(const key of ['note','scale','holeCount','customSteps','wall','fdm','droneNote','sliderSteps'])assert.deepEqual(item.params[key],p[key]);assert.ok(item.changes.length);assert.equal(item.summary.n,d.n);}
});
test('candidate validation and bounded search reject unsuitable results',()=>{
 const p={...defaults,holeCount:5,count:5};assert.throws(()=>design(p));const a=adjustmentOptions(p,{maxAttempts:1,validate:()=>false});assert.equal(a.attempts,1);assert.deepEqual(a.results,[]);const b=adjustmentOptions(p,{maxAttempts:1,maxResults:1});assert.equal(b.results[0].params.count,0);assert.equal(b.results[0].summary.holes,5);
});
test('worker validates adjustment meshes before returning options',async()=>{
 const p={...defaults,holeCount:5,count:5},w=new Worker(new URL('./worker-adapter.mjs',import.meta.url));let result;try{result=await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('adjust timeout')),45000);w.on('error',e=>{clearTimeout(timeout);reject(e)});w.on('message',m=>{if(m.phase==='adjust'||m.error){clearTimeout(timeout);resolve(m);}});w.postMessage({params:p,adjust:true});});}finally{await w.terminate();}assert.equal(result.phase,'adjust');assert.ok(result.results.length);assert.equal(result.results[0].summary.holes,5);
});

test('slider adjustment finds a layout within the original printer and verifies both parts', () => {
 const locked = {note: 'C2', sliderKind: 'u', sliderSteps: 2, width: 62, depth: 65, height: 250};
 const p = {...defaults, ...locked, count: 7, layout: 'hex'};
 assert.throws(() => design(p), /in X\/Y/);
 const {results} = adjustmentOptions(p, {maxResults: 1});
 assert.equal(results.length, 1);
 const {params, changes, summary} = results[0];
 assert.deepEqual(changes, [{key: 'layout', from: 'hex', to: 'square'}]);
 for (const [key, value] of Object.entries(locked)) assert.equal(params[key], value);
 const d = design(params);
 assert.equal(d.slider.kind, 'u');
 assert.equal(d.slider.stops.length, 3);
 for (const part of [[summary.width, summary.depth, summary.height], summary.slider.partSize]) {
  assert.ok(part.every((size, axis) => size <= [p.width, p.depth, p.height][axis]));
 }
});

test('slider adjustment does not trade a larger printer, another mechanism or a shorter range for a fit', () => {
 const locked = {note: 'C2', sliderKind: 'end', sliderSteps: 6, width: 150, depth: 150, height: 250};
 const p = {...defaults, ...locked};
 assert.throws(() => design(p), /telescoping outlet/i);
 const candidates = [...adjustmentCandidates(p)];
 assert.ok(candidates.length > 1);
 for (const candidate of candidates) {
  for (const [key, value] of Object.entries(locked)) assert.equal(candidate[key], value);
 }
 assert.deepEqual(adjustmentOptions(p).results, []);
});
