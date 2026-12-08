import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {design,defaults,normalize,foldOffsetLimit} from '../src/design.js';
import {solvePlacement,symmetricHeight,replanCount,replanFoldHeight} from '../src/ergonomics.js';
import {tuningError,tuningTolerance,holeIntervals} from '../src/holes.js';
import {placementAt} from '../src/hole-editor.js';
import {readProject,projectJSON,audioDefaults} from '../src/project.js';
const raw={...defaults,note:'C1',count:19,holeCount:4,gap:-2,fdm:true,autoFitFolds:true,autoHoleDiameter:true};
const base=design(raw);
const pathLength=d=>d.segments.reduce((s,q)=>s+(q.kind==='line'?Math.abs(q.z1-q.z0):Math.PI*d.p.R),0);
const assertPlan=(d,previous=base)=>{
 const targets = previous.fingerings.map(f => f.note);
 assert.deepEqual(d.fingerings.map(f=>f.note),targets);assert.ok(tuningError(d)<=tuningTolerance);assert.ok(Math.abs(pathLength(d)-d.L)<1e-8);assert.ok(Math.abs(d.L-previous.L)<1e-8);assert.equal(d.p.pitch,previous.p.pitch);assert.ok(d.inlet+d.p.headReserve<=d.p.height);
 for(const h of d.holes)assert.ok(holeIntervals(d,h.diameter,{column:h.column,z:h.z,angle:h.angle}).length);
};
test('asymmetric group gesture actually changes heights and moves other notes, not just the ghost',()=>{
 const h=base.holes[0],patch={column:h.column,z:h.z+40,angle:h.angle};const r=solvePlacement(raw,base,0,patch,{nearest:false});assert.ok(r);assert.equal(r.snapped,false);assertPlan(r.design);
 assert.ok(Math.max(...r.design.upperZ)-Math.min(...r.design.upperZ)>20);assert.ok(r.design.holes.slice(1).every((q,i)=>Math.abs(q.z-base.holes[i+1].z)>1));assert.ok(Math.abs(r.design.holes[0].z-patch.z)<1e-8);
 const restored=readProject(JSON.parse(projectJSON(r.params,audioDefaults))),d=design(restored.params);assert.deepEqual(d.foldOffsets,r.design.foldOffsets);assert.deepEqual(d.holes.map(h=>[h.column,h.z,h.angle,h.diameter]),r.design.holes.map(h=>[h.column,h.z,h.angle,h.diameter]));assertPlan(d);
});
test('symmetric mode never changes upper fold heights; unavailable point snaps to a tuned candidate',()=>{
 const p={...raw,symmetric:true},d=design(p),h=d.holes[0];assert.ok(d.upperZ.every(z=>z===d.upperZ[0]));
 const r=solvePlacement(p,d,0,{column:h.column,z:h.z+40,angle:h.angle});assert.ok(r);assertPlan(r.design);assert.ok(r.design.foldOffsets.every(v=>v===0));assert.ok(Math.abs(r.design.holes[0].z-h.z)>1);assert.ok(r.design.holes.slice(1).some((q,i)=>Math.abs(q.z-d.holes[i+1].z)>1));
 const near=solvePlacement(p,r.design,0,{column:r.design.holes[0].column,z:220,angle:r.design.holes[0].angle},{nearest:true,full:false});assert.ok(near);assert.ok(near.snapped);assertPlan(near.design);assert.ok(near.design.foldOffsets.every(v=>v===0));
});
test('individual gesture keeps other hole positions fixed, and symmetric height changes count rather than acoustic length',()=>{
 const p={...raw,symmetric:true},d=design(p),h=d.holes[0];const r=solvePlacement(p,d,0,{column:h.column,z:h.z+8,angle:h.angle},{group:false});assert.ok(r);assertPlan(r.design);assert.ok(r.design.holes.slice(1).every((q,i)=>Math.abs(q.z-d.holes[i+1].z)<1e-8&&q.column===d.holes[i+1].column&&q.angle===d.holes[i+1].angle));
 const tall=symmetricHeight(p,190);assert.ok(tall);assertPlan(tall.design);assert.notEqual(tall.design.n,d.n);assert.ok(Math.abs(tall.design.inlet-190)<12);assert.ok(tall.design.foldOffsets.every(v=>v===0));
 const count=replanCount(p,15);assert.ok(count);assert.equal(count.design.n,15);assertPlan(count.design);assert.equal(replanCount(p,17),null);
});
test('large asymmetric move exceeds old 80 mm offset cap without violating path length or tuning',()=>{
 const h=base.holes[0],r=solvePlacement(raw,base,0,{column:h.column,z:160,angle:h.angle});assert.ok(r);assert.ok(!r.snapped);assertPlan(r.design);assert.ok(r.design.foldOffsets.some(v=>Math.abs(v)>80));assert.ok(r.design.foldOffsets.every(v=>Math.abs(v)<=foldOffsetLimit));assert.throws(()=>normalize({...raw,foldOffsets:[foldOffsetLimit+1]}));
});

test('angle-only operation is exact, does not move any other hole or fold, and rejects blocked angles',async()=>{
 const {rotateHole}=await import('../src/ergonomics.js');
 const h=base.holes[0],angles=Array.from({length:72},(_,i)=>i*5).filter(a=>a!==h.angle),r=angles.map(a=>rotateHole({...raw,count:0},base,0,a)).find(Boolean);
 assert.ok(r);assert.notEqual(r.design.holes[0].angle,h.angle);assert.equal(r.design.holes[0].z,h.z);assert.equal(r.design.holes[0].column,h.column);assert.equal(r.design.holes[0].s,h.s);assert.equal(r.design.holes[0].diameter,h.diameter);assert.deepEqual(r.design.holes.slice(1),base.holes.slice(1));assert.deepEqual(r.design.foldOffsets,base.foldOffsets);assert.deepEqual(r.design.fingerings,base.fingerings);assert.equal(r.params.count,0);assert.equal(r.params.resolvedCount,base.n);assertPlan(r.design);
 const restored=design(readProject(JSON.parse(projectJSON(r.params,audioDefaults))).params);assert.equal(restored.n,base.n);assert.deepEqual(restored.holes.map(h=>[h.column,h.z,h.angle,h.diameter]),r.design.holes.map(h=>[h.column,h.z,h.angle,h.diameter]));assert.deepEqual(restored.foldOffsets,base.foldOffsets);assertPlan(restored);
 const blocked=angles.find(a=>!rotateHole(raw,base,0,a));assert.ok(blocked!==undefined);assert.equal(solvePlacement(raw,base,0,{column:h.column,z:h.z,angle:blocked}),null);
});
test('direct fold height drag redistributes the other lengths and retunes all requested notes',()=>{
 const i=4,target=base.upperZ[i]+25,r=replanFoldHeight(raw,base,i,target,{nearest:false});assert.ok(r);assert.ok(Math.abs(r.design.upperZ[i]-target)<.01);assert.ok(r.design.upperZ.filter((z,j)=>j!==i&&Math.abs(z-base.upperZ[j])>1).length>=6);assertPlan(r.design);
 const restored=design(r.params);assert.deepEqual(restored.upperZ,r.design.upperZ);assertPlan(restored);
 assert.equal(replanFoldHeight({...raw,symmetric:true},base,i,target),null);assert.equal(replanFoldHeight(raw,base,i,1000,{nearest:false}),null);
});
test('count can be changed by pairs and restored to auto without losing target notes',()=>{
 const a=replanCount(raw,17);assert.ok(a);assert.equal(a.design.n,17);assertPlan(a.design);assert.ok(a.design.foldOffsets.some(v=>Math.abs(v)>1));const b=replanCount(a.params,19);assert.ok(b);assert.equal(b.design.n,19);assertPlan(b.design);assert.equal(replanCount(raw,13),null);const c=replanCount(b.params,0);assert.ok(c);assert.equal(c.params.count,0);assert.equal(c.params.resolvedCount,c.design.n);assertPlan(c.design);assert.equal(design(c.params).n,c.design.n);const autoEdit=replanCount({...raw,count:0},17,{keepAuto:true});assert.ok(autoEdit);assert.equal(autoEdit.params.count,0);assert.equal(autoEdit.params.resolvedCount,17);assert.equal(design(autoEdit.params).n,17);assertPlan(autoEdit.design);
});

const a3 = readProject(JSON.parse(readFileSync(new URL('./fixtures/a3-three-tubes.json', import.meta.url)))).params;

test('D4 can move from tube 3 to tube 2 by shortening their shared fold', () => {
 const original = design(a3), index = 2;
 assert.equal(original.fingerings[index + 1].note, 'D4');
 assert.equal(original.holes[index].column, 3);
 const patch = placementAt(original, index, 2, original.holes[index].z, true);
 const result = solvePlacement(a3, original, index, patch);
 assert.ok(result?.snapped, 'The original Z is too high, but the requested tube can be kept');
 const moved = result.design;
 assert.equal(moved.holes[index].column, 2);
 assert.ok(moved.holes[index].diameter < 3);
 assert.ok(moved.upperZ[0] < original.upperZ[0] - 15);
 assert.equal(moved.n, original.n);
 assertPlan(moved, original);

 const saved = readProject(JSON.parse(projectJSON(result.params, audioDefaults)));
 const reopened = design(saved.params);
 assert.deepEqual(reopened.upperZ, moved.upperZ);
 assert.deepEqual(reopened.holes.map(h => [h.column, h.z, h.angle, h.diameter]),
  moved.holes.map(h => [h.column, h.z, h.angle, h.diameter]));
 assertPlan(reopened, original);
 assert.equal(solvePlacement(a3, original, index, patch, {group: false}), null);
 assert.equal(solvePlacement({...a3, autoHoleDiameter: false}, original, index, patch), null);
});

test('lowering the three-tube fold snaps to a nearby tuned height across a gap', () => {
 const original = design(a3);
 const result = replanFoldHeight(a3, original, 0, 92);
 assert.ok(result?.snapped);
 assert.ok(Math.abs(result.actualHeight - 92) < 2);
 assert.ok(result.actualHeight < original.upperZ[0] - 15);
 assertPlan(result.design, original);

 const exact = replanFoldHeight(result.params, result.design, 0, 90.5, {nearest: false});
 assert.ok(exact && !exact.snapped);
 assert.ok(Math.abs(exact.actualHeight - 90.5) < 0.001);
 assert.equal(exact.design.holes[2].column, 2);
 assertPlan(exact.design, original);
});
