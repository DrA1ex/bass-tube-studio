import {test} from 'node:test';
import assert from 'node:assert/strict';
import {design, defaults} from '../src/design.js';
import {mouthpieceSpec, mouthpieceMesh, membraneCapMesh} from '../src/mouthpiece.js';
import {modalProperties} from '../src/physics.js';
import {cameraDirection, cameraBasis} from '../src/view-state.js';
import {Viewer} from '../src/viewer.js';
import {
 cloneParams,
 manualHoleOverride,
 manualOverrideCount,
 releaseHolePosition,
 resetHoleOverride,
 createPlacementSnapshot
} from '../src/ui-state.js';

test('assembled mouthpiece and cap seat on melody voiceInlet even when drone is taller', () => {
 const d = design({...defaults, note: 'C3', droneNote: 'G1', count: 3, width: 220, depth: 220, height: 300});
 assert.ok(d.drone, 'Drone should be present');
 const melodyInlet = d.segments[0].voiceInlet;
 assert.ok(d.drone.inlet > melodyInlet + 5, `Expected taller drone (${d.drone.inlet}) than melody (${melodyInlet})`);
 assert.equal(d.inlet, d.drone.inlet);

 const spec = mouthpieceSpec(d);
 const mp = mouthpieceMesh(d, {smooth: true, assembled: true});
 const cap = membraneCapMesh(d, {smooth: true, assembled: true});
 const expectedBottom = melodyInlet - spec.socketDepth;
 const expectedCapTop = melodyInlet - spec.socketDepth + spec.totalH + spec.grilleThickness + 0.6;

 assert.ok(Math.abs(mp.bounds[4] - expectedBottom) < 0.2,
  `Mouthpiece bottom ${mp.bounds[4]} should match melody socket ${expectedBottom}`);
 assert.ok(Math.abs(cap.bounds[5] - expectedCapTop) < 0.2,
  `Cap top ${cap.bounds[5]} should match melody rim ${expectedCapTop}`);
});

test('modalProperties selects the shortest-s open hole even when manual holes are out of order', () => {
 const base = design({...defaults, note: 'C2', holeCount: 3});
 assert.equal(base.holes.length, 3);
 const shortHole = {...base.holes[2]};
 const longHole = {...base.holes[0]};
 assert.ok(shortHole.s < longHole.s);

 // Simulate out-of-order holes where index 0 is closer to mouthpiece than index 1.
 const reordered = {...base, holes: [shortHole, longHole, base.holes[1]]};
 const modes = [150, 450, 750];
 const propsReordered = modalProperties(reordered, modes, {fingering: 2});
 const propsExpected = modalProperties({...base, holes: [shortHole]}, modes, {fingering: 1});

 for (let i = 0; i < modes.length; i++) {
  assert.ok(Math.abs(propsReordered[i].Q - propsExpected[i].Q) < 1e-9);
  assert.ok(Math.abs(propsReordered[i].radiation - propsExpected[i].radiation) < 1e-9);
 }
});

test('cameraBasis produces an orthonormal screen basis including top and bottom views', () => {
 for (const [yaw, pitch] of [
  [-0.9, 0.31],
  [-Math.PI / 2, 1.5707],
  [-Math.PI / 2, -1.5707],
  [0, Math.PI / 2],
  [0, -Math.PI / 2]
 ]) {
  const z = cameraDirection(yaw, pitch);
  const {right, up} = cameraBasis(z);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  assert.ok(Math.abs(Math.hypot(...right) - 1) < 1e-12);
  assert.ok(Math.abs(Math.hypot(...up) - 1) < 1e-12);
  assert.ok(Math.abs(dot(right, z)) < 1e-12);
  assert.ok(Math.abs(dot(up, z)) < 1e-12);
  assert.ok(Math.abs(dot(right, up)) < 1e-12);
 }
});

test('placementResolved holes are not treated as manual pins and releasing never locks other holes', () => {
 const resolved = {
  ...defaults,
  holeCount: 3,
  placementResolved: true,
  holeOverrides: [
   {column: 1, z: 40, angle: 90, diameter: 7},
   {column: 2, z: 50, angle: 90, diameter: 7},
   {column: 3, z: 60, angle: 90, diameter: 7}
  ]
 };
 assert.deepEqual(manualHoleOverride(resolved, 0), {});
 assert.equal(manualOverrideCount(resolved), 0);

 const releasedResolved = releaseHolePosition(resolved, 1);
 assert.equal(releasedResolved.placementResolved, false);
 assert.deepEqual(releasedResolved.holeOverrides, []);

 const resetResolved = resetHoleOverride(resolved, 1);
 assert.equal(resetResolved.placementResolved, false);
 assert.deepEqual(resetResolved.holeOverrides, []);

 const manual = {
  ...defaults,
  holeCount: 3,
  placementResolved: false,
  holeOverrides: [{column: 1, z: 40}, {z: 55}, {}]
 };
 assert.deepEqual(manualHoleOverride(manual, 0), {column: 1, z: 40});
 assert.equal(manualOverrideCount(manual), 2);

 const releasedManual = releaseHolePosition(manual, 0);
 assert.equal(releasedManual.placementResolved, false);
 assert.deepEqual(releasedManual.holeOverrides, [{}, {z: 55}, {}]);
 assert.deepEqual(manual.holeOverrides[0], {column: 1, z: 40}, 'Original params must not be mutated');

 const snap = createPlacementSnapshot(manual, 1, 90, {note: 'C2'});
 manual.holeOverrides[1].z = 99;
 assert.equal(snap.params.holeOverrides[1].z, 55, 'Snapshot must deep-clone nested overrides');
 assert.deepEqual(snap.draftDesign, {note: 'C2'});
 assert.notEqual(cloneParams(manual).holeOverrides, manual.holeOverrides);
});

test('Viewer clears replaced head on preview pass, guards zero radius, handles context loss/restore, and disposes cleanly', () => {
 const listeners = new Map();
 const deletedBuffers = [];
 let deletedPrograms = 0;
 let contextLost = false;
 let observerDisconnected = false;

 const prevRO = globalThis.ResizeObserver;
 const prevCE = globalThis.CustomEvent;
 globalThis.ResizeObserver = class {
  observe() {}
  disconnect() { observerDisconnected = true; }
 };
 if (!globalThis.CustomEvent) {
  globalThis.CustomEvent = class extends Event {
   constructor(type, opts = {}) { super(type); this.detail = opts.detail; }
  };
 }

 try {
  let nextId = 1;
  const gl = {
   VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
   ARRAY_BUFFER: 5, STATIC_DRAW: 6, DYNAMIC_DRAW: 7, COLOR_BUFFER_BIT: 8,
   DEPTH_BUFFER_BIT: 16, DEPTH_TEST: 32, FLOAT: 64, LINES: 1, TRIANGLES: 4,
   isContextLost: () => contextLost,
   createProgram: () => ({id: nextId++}),
   createShader: () => ({id: nextId++}),
   shaderSource() {},
   compileShader() {},
   getShaderParameter: () => true,
   getShaderInfoLog: () => '',
   attachShader() {},
   deleteShader() {},
   linkProgram() {},
   getProgramParameter: () => true,
   getProgramInfoLog: () => '',
   createBuffer: () => ({id: nextId++}),
   deleteBuffer: b => deletedBuffers.push(b),
   deleteProgram: () => { deletedPrograms++; },
   getAttribLocation: () => 0,
   getUniformLocation: () => ({}),
   bindBuffer() {},
   bufferData() {},
   viewport() {},
   clearColor() {},
   clear() {},
   enable() {},
   useProgram() {},
   uniformMatrix4fv() {},
   uniform3fv() {},
   uniform1i() {},
   uniform1f() {},
   enableVertexAttribArray() {},
   disableVertexAttribArray() {},
   vertexAttribPointer() {},
   drawArrays() {}
  };

  const canvas = {
   clientWidth: 320,
   clientHeight: 240,
   width: 320,
   height: 240,
   classList: {add() {}, remove() {}},
   getContext: () => gl,
   addEventListener(type, fn, opts) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
    opts?.signal?.addEventListener('abort', () => listeners.get(type)?.delete(fn));
   },
   dispatchEvent(evt) {
    for (const fn of listeners.get(evt.type) || []) fn(evt);
    return true;
   }
  };

  const viewer = new Viewer(canvas);
  const d = design({...defaults, mode: 'length', length: 60, count: 1});
  const tri = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const head = {
   mouthpiece: {positions: tri, normals: tri, bounds: [0, 1, 0, 1, 60, 70]},
   cap: {positions: tri, normals: tri, bounds: [0, 1, 0, 1, 70, 75]}
  };

  viewer.setModel(d, {positions: tri, normals: tri, bounds: [0, 10, 0, 10, 0, 60], head}, {fit: true});
  assert.equal(viewer.headMpCount, 3);
  assert.equal(viewer.headCapCount, 3);

  // An intermediate pass may replace the tube before its matching head is built.
  viewer.setModel(d, {positions: tri, normals: tri, bounds: [0, 10, 0, 10, 0, 60]}, {fit: false});
  assert.equal(viewer.headMpCount, 0);
  assert.equal(viewer.headCapCount, 0);
  assert.equal(viewer.bounds[5], 60);

  // A final axial preview can attach a new head without a lid.
  viewer.setModel(d, {positions: tri, normals: tri, bounds: [0, 10, 0, 10, 0, 60], head: {mouthpiece: head.mouthpiece}}, {fit: false});
  assert.equal(viewer.headMpCount, 3);
  assert.equal(viewer.headCapCount, 0);
  assert.equal(viewer.bounds[5], 70);

  // Zero-radius bounds must not produce NaN/Infinity camera distance.
  viewer.bodyBounds = [0, 0, 0, 0, 0, 0];
  viewer.headBounds = [];
  viewer.updateBounds(false);
  assert.ok(Number.isFinite(viewer.distance));

  // Explicit head: null clears head.
  viewer.setModel(d, {positions: tri, normals: tri, bounds: [0, 10, 0, 10, 0, 60], head: null}, {fit: false});
  assert.equal(viewer.headMpCount, 0);
  assert.equal(viewer.headCapCount, 0);

  // Context lost & restored lifecycle.
  let lostPrevented = false;
  let restoredEvents = 0;
  canvas.addEventListener('viewer-context-restored', () => restoredEvents++);
  contextLost = true;
  canvas.dispatchEvent({type: 'webglcontextlost', preventDefault() { lostPrevented = true; }});
  assert.equal(lostPrevented, true);
  viewer.draw(); // Must no-op safely while context is lost.
  contextLost = false;
  canvas.dispatchEvent({type: 'webglcontextrestored'});
  assert.equal(restoredEvents, 1);

  viewer.dispose();
  assert.equal(observerDisconnected, true);
  assert.equal(deletedBuffers.length, 10);
  assert.equal(deletedPrograms, 1);
  assert.equal(viewer.gl, null);
 } finally {
  globalThis.ResizeObserver = prevRO;
  globalThis.CustomEvent = prevCE;
 }
});
