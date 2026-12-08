import {test} from 'node:test';
import assert from 'node:assert/strict';
import {design,defaults} from '../src/design.js';
import {holeAccess,holeSteps,tuningError,tuningTolerance,remapNotePins} from '../src/holes.js';
import {sideLanes,sidePlacementAt} from '../src/hole-editor.js';
import {ergonomicOptions} from '../src/adjust.js';
const base={...defaults,note:'C1',count:19,holeCount:4,gap:-2,fdm:true,autoFitFolds:true,autoHoleDiameter:true};
test('all requested notes are jointly tuned after moving a physical pin',()=>{
 const d=design(base),h=d.holes[0],pin={column:h.column,z:h.z+20,angle:h.angle};
 const after=design({...base,holeOverrides:[pin]});
 assert.ok(tuningError(d)<tuningTolerance);assert.ok(tuningError(after)<tuningTolerance);
 assert.deepEqual(after.fingerings.map(f=>f.note),d.fingerings.map(f=>f.note));
 assert.equal(after.holes[0].column,pin.column);assert.ok(Math.abs(after.holes[0].z-pin.z)<1e-8);assert.equal(after.holes[0].angle,pin.angle);
 assert.ok(Math.abs(after.L-d.L)<1e-8);assert.equal(after.p.pitch,d.p.pitch);assert.ok(after.foldOffsets.some(x=>Math.abs(x)>1e-4));
});
test('changing selected intervals retains the pins of unchanged notes, not their row indices',()=>{
 const pins=[{column:17,z:48},{column:15,z:60},{column:13,z:90}];
 assert.deepEqual(remapNotePins([2,4,7],[1,4,7,9],pins),[{},pins[1],pins[2],{}]);
 const d=design({...base,scale:'custom',customSteps:[2,3,5,7]});assert.deepEqual(d.fingerings.map(f=>f.note),['C1','D1','D#1','F1','G1']);assert.ok(tuningError(d)<tuningTolerance);
});
test('physical side editor uses actual projected mouth coordinates and excludes inaccessible directions',()=>{
 const d=design(base),azimuth=315,projection=sideLanes(d,0,azimuth);
 assert.ok(projection.lanes.length>0&&projection.lanes.length<d.n);assert.ok(projection.lanes.every(l=>holeAccess(d,l.line,l.angle,3)));
 for(const lane of projection.lanes){const z=(lane.space.zLow+lane.space.zHigh)/2,patch=sidePlacementAt(d,0,azimuth,lane.x,z,false,projection);assert.ok(patch);assert.equal(patch.column,lane.column);assert.ok(Math.abs(patch.z-z)<.1);}
 assert.equal(sidePlacementAt(d,0,azimuth,1e5,50,true,projection),null);
});
test('ergonomic search never trades requested notes for smaller span',()=>{
 const d=design(base),result=ergonomicOptions(base);assert.ok(result.best);assert.equal(result.attempts,1); // The existing span meets the target; no redundant search.assert.ok(result.best.span<=d.handSpan+1e-8);assert.ok(result.best.error<=tuningTolerance);
 const a=design(result.best.params);assert.deepEqual(holeSteps(a.p),holeSteps(d.p));assert.deepEqual(a.fingerings.map(f=>f.note),d.fingerings.map(f=>f.note));assert.ok(tuningError(a)<=tuningTolerance);assert.equal(a.n,d.n);assert.equal(a.p.pitch,d.p.pitch);
});

test('ergonomic recovery tests body diameter early and keeps every requested pitch',()=>{
 const p={...defaults,note:'C2',count:7,holeCount:4,outer:10,autoFitFolds:true,autoHoleDiameter:true};assert.throws(()=>design(p));const result=ergonomicOptions(p,{maxAttempts:4,timeLimit:30000});assert.ok(result.best);assert.ok(result.attempts<=4);assert.notEqual(result.best.params.outer,p.outer);assert.equal(result.best.params.wall,p.wall);assert.equal(result.best.params.height,p.height);const d=design(result.best.params);assert.deepEqual(holeSteps(d.p),holeSteps(p));assert.equal(d.note,p.note);assert.ok(tuningError(d)<=tuningTolerance);assert.equal(d.n,p.count);
});
