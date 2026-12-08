import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {design, normalize, noteFrequency} from '../src/design.js';
import {replanFoldHeight} from '../src/ergonomics.js';
import {mesh} from '../src/mesh.js';
import {projectJSON, readProject} from '../src/project.js';
import {returnSliderMesh} from '../src/return-slider-mesh.js';
import {sliderMesh, sliderModes, sliderTuning} from '../src/slider.js';

const checkStops = d => {
 for (let i = 0; i < d.slider.stops.length; i++) {
  const stop = d.slider.stops[i];
  if (i) assert.ok(stop.travel > d.slider.stops[i - 1].travel);
  assert.ok(Math.abs(sliderModes(d, stop.travel, 1)[0] - stop.frequency) < 1e-5);
 }
};

test('U designs select the last lower return groups, with a fixed open outlet and fitted travel', () => {
 const raw = {note: 'C2', sliderSteps: 2};
 let lastTravel = Infinity;
 for (const [sliderKind, pairs] of [['u', 1], ['uu', 2], ['uauto', 3]]) {
  const d = design({...raw, sliderKind});
  const s = d.slider;
  assert.equal(d.n, 7);
  assert.equal(s.pairs, pairs);
  assert.equal(s.q, 2 * pairs);
  assert.equal(s.legs.at(-1), d.n - 2);
  assert.equal(s.legs[0], d.n - 1 - s.q);
  assert.equal(s.returns.length, pairs);
  assert.equal(d.segments.filter(segment => segment.moving).length, pairs);
  assert.equal(d.bodySegments.filter(segment => segment.kind === 'turn').length, d.n - 1 - pairs);
  assert.equal(d.bodySegments.at(-1).z1, 0);
  assert.ok(s.travel < lastTravel);
  assert.ok(Math.abs(s.tenon + s.shoulderZ - s.travel - s.overlap) < 1e-8);
  assert.ok(Math.abs(d.p.a - s.outer - s.clearance) < 1e-8);
  checkStops(d);
  lastTravel = s.travel;
 }
});

test('slide validation keeps legacy end profiles and rejects incompatible return profiles', () => {
 const previous = readProject({version: 1, params: {note: 'C3', sliderSteps: 2}});
 assert.equal(previous.params.sliderKind, 'end');
 assert.equal(design(previous.params).slider.kind, 'end');
 assert.equal(design({sliderKind: 'uauto'}).slider, null);
 assert.equal(design({sliderKind: 'u', sliderPairs: 3, sliderSteps: 2}).slider.pairs, 3);
 assert.throws(() => normalize({sliderKind: 'other'}), /slider mechanism/);
 assert.throws(() => normalize({sliderPairs: 1.5}), /must be an integer/);
 assert.throws(() => design({sliderKind: 'uu', sliderSteps: 2, count: 3}), /at least 5/);
 assert.throws(() => design({sliderKind: 'u', sliderSteps: 2, holeCount: 1}), /tone holes/);
 assert.throws(() => design({sliderKind: 'u', sliderSteps: 2, droneNote: 'C3'}), /drone/);
 assert.throws(() => design({sliderKind: 'u', sliderSteps: 2, mode: 'length'}), /by note/);
});

test('U-auto adds returns only when a shallower route cannot cover the requested range', () => {
 const raw = {note: 'C3', sliderKind: 'uauto'};
 const short = design({...raw, sliderSteps: 2});
 const long = design({...raw, sliderSteps: 6});
 assert.equal(short.n, 3);
 assert.equal(short.slider.pairs, 1);
 assert.equal(long.n, 5);
 assert.equal(long.slider.pairs, 2);
 checkStops(long);
});

function checkPrintableParts(d) {
 const sizes = bounds => [0,2,4].map(axis => bounds[axis + 1] - bounds[axis]);
 const limits = [d.p.width,d.p.depth,d.p.height];
 const body = mesh(d, 0.45), moving = returnSliderMesh(d);
 const bodyDimensions = sizes(body.bounds), movingDimensions = sizes(moving.bounds);
 assert.ok(bodyDimensions.every((size,axis) => size <= limits[axis]), `Body XYZ ${bodyDimensions}, bed ${limits}`);
 assert.ok(movingDimensions.every((size,axis) => size <= limits[axis]), `Moving block XYZ ${movingDimensions}, bed ${limits}`);
 for (let axis = 0; axis < 2; axis++) {
  assert.ok(Math.abs(bodyDimensions[axis] - [d.w,d.d][axis]) < 0.02);
  assert.ok(Math.abs(movingDimensions[axis] - sizes(d.slider.printBounds)[axis]) < 0.02);
 }
 assert.ok(Math.abs(d.slider.tenon + d.slider.shoulderZ - d.slider.travel - d.slider.overlap) < 1e-8);
 checkStops(d);
}

test('upright slider STL parts fit a narrow bed after rotating the socket axes together', () => {
 const raw = {note: 'C2', sliderKind: 'u', sliderSteps: 2, layout: 'hex', count: 7};
 const original = design(raw);
 const d = design({...raw,width: 62,depth: 68});
 assert.deepEqual(d.cols,original.cols.map(([x,y]) => [-y,x]));
 assert.deepEqual(d.slider.stops,original.slider.stops);
 checkPrintableParts(d);
 assert.throws(() => design({...raw,width: 62,depth: 65}), /slider body.+X\/Y/);
});

test('return slider print envelopes fit the actual FDM projection', () => {
 const raw = {note: 'C2', sliderKind: 'uauto', sliderSteps: 7, layout: 'dense', count: 7, fdm: true, fdmAngle: 60};
 const d = design({...raw,width: 85,depth: 77});
 checkPrintableParts(d);
 assert.throws(() => design({...raw,width: 84,depth: 75}), /slider body.+X\/Y/);
});

test('end slider distinguishes its print height from its socket length', () => {
 assert.throws(() => design({note: 'C2', sliderSteps: 6}), /522\.1 mm on Z, with 250 mm available/);
 assert.throws(() => design({note: 'C2', sliderSteps: 2, symmetric: true}), /The last straight tube.+173\.7 mm, with 164\.1 mm available/);
 const p = normalize({note: 'C2', sliderSteps: 2, height: 174.25});
 const s = sliderTuning(p,noteFrequency('C2'),6);
 assert.ok(s.tenon+s.flange < p.height);
 assert.ok(s.tenon+s.flange > p.height-0.1);
});

test('the C2 end slider fits two semitones on the default printer with a round sliding socket', () => {
 const raw = {note: 'C2', layout: 'dense', sliderKind: 'end', sliderSteps: 2};
 for (const patch of [{}, {fdm:true, fdmAngle:60}, {sliderSteps:1}]) {
  const params = {...raw,...patch}, d = design(params);
  const {p,slider} = d;
  const outlet = d.segments.at(-1);
  assert.equal(d.n,7);
  assert.equal(slider.kind,'end');
  assert.ok(d.inlet+p.headReserve < p.height);
  assert.ok(outlet.z0 >= slider.tenon+2);
  assert.ok(Math.abs(slider.tenon-slider.travel-12) < 1e-8);
  assert.ok(Math.abs(slider.inner-6.45) < 1e-8);
  assert.ok(slider.tenon+slider.flange < p.height);
  const part = sliderMesh(slider);
  let top = 0;
  for (let i=2;i<part.length;i+=3) top = Math.max(top,part[i]);
  assert.ok(Math.abs(top-slider.tenon-slider.flange) < 1e-4);
  const body = mesh(d,0.3);
  for (const [axis,limit] of [p.width,p.depth,p.height].entries()) {
   assert.ok(body.bounds[2*axis+1]-body.bounds[2*axis] <= limit);
  }
  let closestWall = Infinity;
  for (let i=0;i<body.positions.length;i+=3) {
   const z = body.positions[i+2];
   if (z < -0.1 || z > slider.tenon) continue;
   closestWall = Math.min(closestWall,Math.hypot(body.positions[i]-outlet.x,body.positions[i+1]-outlet.y));
  }
  assert.ok(closestWall-slider.outer > 0.26, `Minimum radial clearance ${closestWall-slider.outer} mm`);
  checkStops(d);
  const reopened = design(readProject(JSON.parse(projectJSON(params))).params);
  assert.deepEqual(reopened.foldOffsets,d.foldOffsets);
  assert.deepEqual(reopened.segments,d.segments);
  assert.deepEqual(reopened.slider,d.slider);
 }
});

test('end slider respects locked folds and keeps higher ranges within a genuinely taller printer', () => {
 const raw = {note:'C2',layout:'dense',sliderSteps:2,count:7};
 const fixed = design({...raw,foldOffsets:[0,0,21],placementResolved:true,resolvedCount:7});
 assert.deepEqual(fixed.foldOffsets,[0,0,21]);
 assert.throws(() => design({...raw,foldOffsets:[0,0,0]}), /The last straight tube is too short/);
 assert.throws(() => design({...raw,width:59,depth:56}), /An adjacent bend obstructs.+slider body.+X\/Y/);
 assert.throws(() => design({note:'C2',sliderSteps:3}), /259\.1 mm on Z, with 250 mm available/);
 const taller = design({note:'C2',height:322,sliderSteps:3});
 assert.equal(taller.slider.kind,'end');
 assert.ok(taller.inlet+taller.p.headReserve <= taller.p.height);
 checkStops(taller);

 const safeOld = design({note:'C2',layout:'square',count:7,sliderSteps:1,foldOffsets:[0,0,0]});
 assert.equal(safeOld.p.pitch,18.5);
 assert.deepEqual(safeOld.foldOffsets,[0,0,0]);
});

test('the U-auto sample imports and a manual fold move retunes its musical stops', () => {
 const path = new URL('../examples/C2-U-auto-6.json', import.meta.url);
 const {params} = readProject(JSON.parse(readFileSync(path, 'utf8')));
 const d = design(params);
 const requested = d.upperZ[0] + 8;
 const fold = replanFoldHeight(params, d, 0, requested, {nearest: false});
 assert.ok(fold);
 assert.ok(Math.abs(fold.actualHeight - requested) <= 0.1);
 assert.ok(Math.abs(d.slider.travel - fold.design.slider.travel) > 0.01);
 checkStops(fold.design);
 const s = d.slider;
 assert.ok(d.inlet + d.p.headReserve < d.p.height);
 assert.ok(s.printBounds[5] < d.p.height);
 assert.ok(d.inlet - s.assembledBounds[4] + s.travel > d.p.height);
});

test('the moving FDM return mesh preserves the cylindrical part of each tenon', () => {
 const d = design({sliderKind: 'uu', sliderSteps: 2, fdm: true});
 const s = d.slider;
 const cols = s.legs.map(i => d.cols[i]);
 const m = returnSliderMesh(d, {assembled: true});
 let largestRadius = 0;
 // Include the entrance to the socket, where a rounded turn end would
 // extend past the shoulder into the fixed body.
 for (let i = 0; i < m.positions.length; i += 3) {
  const z = m.positions[i + 2];
  if (z < -0.2) continue;
  let distance = Infinity;
  for (const [x, y] of cols) {
   distance = Math.min(distance, Math.hypot(m.positions[i] - x, m.positions[i + 1] - y));
  }
  largestRadius = Math.max(largestRadius, distance);
 }
 assert.ok(largestRadius > s.outer - 0.01 && largestRadius <= s.outer + 0.01);
});
