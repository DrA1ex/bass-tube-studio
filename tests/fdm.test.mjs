import {test} from 'node:test';
import assert from 'node:assert/strict';
import {design,defaults,normalize,noteFrequency} from '../src/design.js';
import {roofProfile,roofDistance,roofAngle,upperArchSupport,bendExtraLength,shapedPathExtra} from '../src/fdm.js';
import {modalProperties} from '../src/physics.js';
import {noteSound,playableNotes,makeSequence} from '../src/playback.js';
import {readProject,projectJSON,audioDefaults} from '../src/project.js';
import {mesh} from '../src/mesh.js';

test('FDM roof is tangential, preserves cross-section area and has increased perimeter',()=>{
 const a=7.75;
 for(const angle of [0,Math.PI/12,Math.PI/4,Math.PI/3]){
  const {r,tip,perimeter}=roofProfile(a,angle);
  assert.ok(Math.abs(roofDistance(0,tip,a,angle))<1e-10);
  assert.ok(Math.abs(roofDistance(r*Math.sin(angle),r*Math.cos(angle),a,angle))<1e-10);
  assert.ok(roofDistance(0,tip-.1,a,angle)<0);
  assert.ok(roofDistance(0,tip+.1,a,angle)>0);
  // Numerical area integration, using the actual signed field rather than area metadata.
  const h=.08;let inside=0;
  for(let x=-a-h;x<=a+h;x+=h)for(let y=-a-h;y<=tip+h;y+=h)if(roofDistance(x,y,a,angle)<0)inside++;
  assert.ok(Math.abs(inside*h*h/(Math.PI*a*a)-1)<.01);
  assert.ok(perimeter>=2*Math.PI*a-1e-9);if(angle>0)assert.ok(perimeter>2*Math.PI*a);
 }
 assert.equal(roofAngle(45,0),0);assert.ok(Math.abs(roofAngle(45,1)-Math.PI/4)<1e-12);
 const R=15,ro=9.75,r=R-ro;
 assert.ok(upperArchSupport(r/2,0,.65*r,R,ro)<0);assert.ok(upperArchSupport(0,0,.7*r,R,ro)>0);assert.equal(upperArchSupport(r/2,ro,.65*r,R,ro),Infinity);
});
test('dense FDM preserves straight pitch and length; non-dense retains conservative clearance',()=>{
 const round=design(defaults);
 for(const fdmAngle of [45,60]){
  const d=design({...defaults,fdm:true,fdmAngle});
  assert.equal(d.p.R,round.p.R);assert.equal(d.p.pitch,round.p.pitch);assert.ok(d.p.turnOuter>d.p.turnPlanar);assert.ok(d.p.pitch-2*d.p.a>=d.p.wall-1e-8);
  const separated=normalize({...defaults,layout:'hex',fdm:true,fdmAngle});assert.ok(separated.pitch*Math.sqrt(3)/2>=2*(separated.turnOuter-separated.wall)+separated.web-1e-8);
  assert.ok(d.w<=d.p.width&&d.d<=d.p.depth&&d.inlet+d.p.headReserve<=d.p.height);
  assert.ok(Math.abs(d.L-round.L)<1e-7);assert.ok(Math.abs(d.frequency-noteFrequency('C2'))<1e-7);
  assert.ok(Math.abs(d.segments.reduce((sum,s)=>sum+(s.kind==='line'?Math.abs(s.z1-s.z0):Math.PI*d.p.R),0)-d.L)<1e-7);
 }
 assert.throws(()=>design({...defaults,fdm:true,fdmAngle:61}));assert.throws(()=>normalize({...defaults,fdm:'true'}));
 assert.throws(()=>design({...defaults,fdm:true,fdmAngle:60,width:50,depth:50}));
});
test('FDM damping is derived from traversed shaped bends and changes rendered PCM',()=>{
 const a=design(defaults),b=design({...defaults,fdm:true}),c=design({...defaults,fdm:true,fdmAngle:60});
 const qa=modalProperties(a,a.modes),qb=modalProperties(b,b.modes),qc=modalProperties(c,c.modes);
 assert.equal(qa[0].shapeLoss,0);assert.ok(qb[0].shapeLoss>0&&qc[0].shapeLoss>qb[0].shapeLoss);
 assert.ok(qa[0].Q>qb[0].Q&&qb[0].Q>qc[0].Q);assert.ok(qb[0].driveGain<1);
 assert.ok(Math.abs(shapedPathExtra(b)-(b.n-1)*bendExtraLength(b.p))<1e-7);
 assert.equal(shapedPathExtra(b,{path:Math.abs(b.segments[0].z1-b.segments[0].z0)/2}),0);
 const settings={...audioDefaults,duration:.4,breath:0,sampleRate:8000};
 const pcmA=noteSound(a,playableNotes(a)[0],settings),pcmB=noteSound(b,playableNotes(b)[0],settings);
 assert.ok(pcmB.every(Number.isFinite));assert.ok(pcmB.some((x,i)=>Math.abs(x-pcmA[i])>1e-5));
 const h=design({...defaults,fdm:true,holeCount:2});assert.equal(h.fingerings.length,3);
 assert.ok(modalProperties(h,h.modes)[0].shapeLoss>0);
 const note=playableNotes(h).at(-1),open=modalProperties(h,note.modes,{fingering:2});assert.ok(open[0].shapeLoss>0);
 assert.equal(makeSequence(h,playableNotes(h),settings,{sequence:true,sampleRate:8000}).cues.length,3);
 const pair=design({...defaults,note:'G3',droneNote:'C4',fdm:true});
 assert.ok(modalProperties(pair,pair.drone.modes,{drone:true})[0].shapeLoss>0);
 const slider=design({...defaults,note:'G2',sliderSteps:2,fdm:true});assert.ok(modalProperties(slider,slider.modes)[0].shapeLoss>0);
});
test('straight instrument unchanged by FDM; old projects default to round',()=>{
 const p={...defaults,mode:'length',length:60,count:1},a=design(p),b=design({...p,fdm:true,fdmAngle:60});
 assert.deepEqual(a.modes,b.modes);assert.deepEqual(modalProperties(a,a.modes),modalProperties(b,b.modes));
 assert.deepEqual(mesh(a,1.1).positions,mesh(b,1.1).positions);
 const old={...p};delete old.fdm;delete old.fdmAngle;
 assert.equal(readProject({version:1,params:old}).params.fdm,false);
 const updated={...p,fdm:true,fdmAngle:55};assert.deepEqual(readProject(JSON.parse(projectJSON(updated,audioDefaults))).params,updated);
});
