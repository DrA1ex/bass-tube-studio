import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Worker} from 'node:worker_threads';
import {design,defaults,noteFrequency} from '../src/design.js';
import {tuningError} from '../src/holes.js';
import {resultParams} from '../src/ergonomics.js';
import {mesh,stl} from '../src/mesh.js';
import {allowedQuality,readProject,projectJSON,audioDefaults} from '../src/project.js';
import {makeSequence,playableNotes} from '../src/playback.js';

test('impossible fundamental must not silently return a lower note',()=>{
 for(const params of [
  {note:'G5',headCorrection:100,seatLength:30,height:400,headReserve:0},
  {note:'C6',headCorrection:100,seatLength:8,height:400,headReserve:0},
  {note:'G4',outer:10,module:48,seatLength:30,wall:1.2,height:400,headReserve:0}
 ])assert.throws(()=>design({...defaults,...params}),/resonance|socket/i);
 for(const p of [{note:'G3'},{note:'C2',outer:30},{note:'C2',headCorrection:-30},{note:'C2',bendCorrection:2}]){
  const d=design({...defaults,...p});assert.ok(Math.abs(1200*Math.log2(d.frequency/noteFrequency(p.note)))<.1);
 }
 assert.throws(()=>noteFrequency('C2',NaN));assert.throws(()=>noteFrequency(null));
});
test('report and acoustic panel agree with all-closed fingering',()=>{
 const d=design({...defaults,holeCount:4});assert.equal(d.frequency,d.fingerings[0].frequency);assert.deepEqual(d.modes,d.fingerings[0].modes);assert.equal(d.cents,d.fingerings[0].cents);assert.notEqual(d.frequency,noteFrequency(d.note));
 for(let i=1;i<d.fingerings.length;i++){assert.ok(d.fingerings[i].frequency>d.fingerings[i-1].frequency);assert.ok(Math.abs(d.fingerings[i].cents)<=45);}
});
test('thin-wall STL quality agrees at floating-point boundary',()=>{
 assert.deepEqual(allowedQuality(1.2,[1.1,.8,.55]),[.8,.55]);const d=design({...defaults,mode:'length',length:60,count:1,wall:1.2});assert.ok(mesh(d,.8).triangles>0);assert.throws(()=>mesh(d,1.1),/mesh step/);
});
test('STL binary normals and vertices are valid after direct serialization',()=>{
 const v=new Float32Array([0,0,0,2,0,0,0,3,0]),b=stl(v),d=new DataView(b);assert.equal(b.byteLength,134);assert.equal(d.getUint32(80,true),1);assert.deepEqual([84,88,92].map(i=>d.getFloat32(i,true)),[0,0,1]);assert.deepEqual(Array.from({length:9},(_,i)=>d.getFloat32(96+4*i,true)),Array.from(v));assert.throws(()=>stl(new Float32Array(2)));assert.throws(()=>stl(new Float32Array(0)));
});
test('projects persist audio and geometry; old local storage migrates safely',()=>{
 const p={...defaults,note:'G2',customSteps:[2,5,7],scale:'custom',holeCount:3},a={...audioDefaults,bpm:150,volume:.4,excitation:'impulse'};
 assert.deepEqual(readProject(JSON.parse(projectJSON(p,a))),{params:p,audio:a});
 assert.deepEqual(readProject({...p,unrecognized:{large:true}},{legacy:true}),{params:p,audio:{...audioDefaults}});
 assert.deepEqual(readProject({version:1,params:p,audio:{volume:8,bpm:0,duration:'2',excitation:'other'}}).audio,{...audioDefaults});
 for(const obj of [null,[],{version:2,params:p},{version:1,params:null},{version:1,params:{wall:'2'}}])assert.throws(()=>readProject(obj));
});
test('scale cue positions do not accumulate rounding errors at 90 BPM',()=>{
 const d=design({...defaults,holeCount:4}),notes=playableNotes(d),clip=makeSequence(d,notes,audioDefaults,{sequence:true,bpm:90});
 clip.cues.forEach((cue,i)=>assert.equal(Math.round(cue.start*44100),i*29400));assert.throws(()=>makeSequence(d,[],audioDefaults));
});
function runWorker(data, until) {
 return new Promise((resolve, reject) => {
  const w = new Worker(new URL('./worker-adapter.mjs', import.meta.url));
  const messages = [];
  let settled = false;
  const finish = error => {
   if (settled) return;
   settled = true;
   clearTimeout(timer);
   w.terminate().then(
    () => (error ? reject(error) : resolve(messages)),
    () => (error ? reject(error) : resolve(messages))
   );
  };
  const timer = setTimeout(() => finish(Error('Worker timeout')), 20000);
  w.on('error', finish);
  w.on('message', m => {
   messages.push(m);
   if (until(m)) finish();
  });
  w.postMessage(data);
 });
}
test('worker plans actual geometry and transfers mesh, supports validation-only and errors',async()=>{
 const params={...defaults,mode:'length',length:60,count:1};const messages=await runWorker({params},m=>m.phase==='mesh'||m.error);
 assert.equal(messages.length,2);const [plan,m]=messages;assert.equal(plan.phase,'plan');assert.equal(plan.design.L,60);assert.equal(m.phase,'mesh');assert.ok(m.positions instanceof Float32Array);assert.equal(m.positions.length,m.triangles*9);assert.ok(m.volume>0);
 const [validation]=await runWorker({params,planOnly:true},()=>true);assert.equal(validation.phase,'plan');assert.equal(validation.design.L,60);
 const [error]=await runWorker({params:{...params,count:2}},()=>true);assert.match(error.error,/must be odd/);
 const [out]=await runWorker({design:plan.design,step:1.1,exporting:true},()=>true);assert.equal(out.phase,'mesh');assert.equal(new DataView(out.buffer).getUint32(80,true),out.triangles);
});

test('a failed seven-straight A3 can offer a tuned automatic fit without moving manual pins', async () => {
 const params = {note: 'A3', holeCount: 1, count: 7};
 const [failure] = await runWorker({params}, () => true);
 assert.match(failure.error, /B3.*60\.6 cents/);
 const {fixedCount, hole, alternative} = failure.layoutDiagnostic;
 assert.equal(fixedCount, 7);
 assert.equal(hole.note, 'B3');
 assert.ok(hole.closestCents > 60 && hole.closestCents < 61);
 assert.equal(alternative.count, 3);
 assert.equal(alternative.design.p.count, 0);
 assert.equal(alternative.design.p.holeCount, 1);
 assert.ok(tuningError(alternative.design) < 0.2);
 const [preview] = await runWorker({design: alternative.design, step: 0.8}, () => true);
 assert.equal(preview.phase, 'mesh');

 const inherited = {...params, count: 0, placementResolved: true, resolvedCount: 7};
 const [inheritedFailure] = await runWorker({params: inherited}, () => true);
 assert.equal(inheritedFailure.layoutDiagnostic.alternative.count, 3);

 const [released] = await runWorker({params: {...inherited, placementResolved: false}, planOnly: true}, () => true);
 assert.equal(released.design.n, 3);

 const previous = {...inherited, note: 'A2'};
 const previousDesign = design(previous);
 assert.ok(tuningError(previousDesign) <= 5);
 const inheritedPins = {...resultParams(previous, previousDesign), note: 'A3'};
 assert.equal(inheritedPins.holeOverrides[0].column, 7);
 const [constrained] = await runWorker({params: inheritedPins}, () => true);
 assert.equal(constrained.layoutDiagnostic.fixedCount, 7);
 assert.equal(constrained.layoutDiagnostic.alternative, null);

 for (const constraint of [{holeOverrides: [{column: 7, z: 50.641}]}, {foldOffsets: [0, 0, 9]}]) {
  const [blocked] = await runWorker({params: {...params, ...constraint}}, () => true);
  assert.equal(blocked.layoutDiagnostic.alternative, null);
 }
});

test('one straight A3 reports the required Z and works when the configured height permits it', async () => {
 const params = {note: 'A3', holeCount: 1, count: 1};
 const [failure] = await runWorker({params}, () => true);
 assert.match(failure.error, /One straight tube requires 420\.13 mm on Z.*printer height is 250 mm/);
 const {height, alternative} = failure.layoutDiagnostic;
 assert.ok(Math.abs(height.bodyHeight - 385.122727) < 1e-5);
 assert.equal(height.headReserve, 35);
 assert.equal(alternative.count, 3);
 assert.ok(Math.abs(alternative.length - height.bodyHeight) < 1e-8);
 assert.ok(Math.abs(alternative.design.inlet - 140.334421) < 1e-5);

 const tall = design({...params, height: 400, headReserve: 14.8});
 assert.equal(tall.n, 1);
 assert.equal(tall.holes.length, 1);
 assert.ok(tuningError(tall) < 0.2);

 const pin = {column: 3, z: 50.6413, angle: 30, diameter: 8};
 const [pinned] = await runWorker({params: {...params, holeOverrides: [pin]}}, () => true);
 const rescue = pinned.layoutDiagnostic.alternative;
 assert.equal(rescue.count, 3);
 assert.deepEqual(rescue.design.p.holeOverrides, [pin]);
 for (const [key, value] of Object.entries(pin)) assert.ok(Math.abs(rescue.design.holes[0][key] - value) < 1e-6);
});
