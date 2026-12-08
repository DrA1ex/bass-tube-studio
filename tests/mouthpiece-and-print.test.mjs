import test from 'node:test';
import assert from 'node:assert/strict';
import {design, defaults} from '../src/design.js';
import {readProject, projectJSON} from '../src/project.js';
import {mouthpieceSpec, mouthpieceMesh, membraneCapMesh} from '../src/mouthpiece.js';
import {estimatePrint, formatDuration} from '../src/print-estimate.js';
import {stl} from '../src/mesh.js';

function invalidEdgeCount(positions) {
 const edges = new Map();
 const key = (x, y, z) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
 for (let i = 0; i < positions.length; i += 9) {
  const pts = [
   key(positions[i], positions[i + 1], positions[i + 2]),
   key(positions[i + 3], positions[i + 4], positions[i + 5]),
   key(positions[i + 6], positions[i + 7], positions[i + 8])
  ];
  for (let e = 0; e < 3; e++) {
   const a = pts[e], b = pts[(e + 1) % 3];
   const forward = a < b;
   const k = forward ? `${a}|${b}` : `${b}|${a}`;
   const [count, winding] = edges.get(k) || [0, 0];
   edges.set(k, [count + 1, winding + (forward ? 1 : -1)]);
  }
 }

 let bad = 0;
 for (const [count, winding] of edges.values()) if (count !== 2 || winding !== 0) bad++;
 return bad;
}

test('lower floor and extrusion width work and persist cleanly in projects', () => {
 const raw = {...defaults, floor: 0.8, extrusionWidth: 0.6, wall: 1.8, headChamberGap: 4.2, headCapHeight: 12};
 const d = design(raw);
 assert.equal(d.p.floorResolved, 0.8);
 assert.equal(d.p.extrusionWidth, 0.6);
 assert.equal(d.p.wall, 1.8);

 const saved = JSON.parse(projectJSON(raw, {bpm: 90, duration: 1.6}));
 const loaded = readProject(saved);
 assert.equal(loaded.params.floor, 0.8);
 assert.equal(loaded.params.extrusionWidth, 0.6);
 assert.equal(loaded.params.headChamberGap, 4.2);
 assert.equal(loaded.params.headCapHeight, 12);

 // Old projects without the new fields still migrate cleanly with defaults.
 const legacy = readProject({version: 1, params: {mode: 'note', note: 'C2', wall: 2.0}});
 assert.equal(legacy.params.extrusionWidth, defaults.extrusionWidth);
 assert.equal(legacy.params.headChamberGap, defaults.headChamberGap);
});

test('print estimator produces realistic PLA weight and duration across nozzle widths', () => {
 const fine = estimatePrint(100000, 180, 0.2);
 const std = estimatePrint(100000, 180, 0.4);
 const wide = estimatePrint(100000, 180, 0.6);

 assert.ok(Math.abs(std.weightG - 124) < 1, '100 cm³ PLA should weigh ~124 g');
 assert.ok(fine.minutes > std.minutes, '0.2 mm nozzle should take longer than 0.4 mm');
 assert.ok(std.minutes > wide.minutes, '0.4 mm nozzle should take longer than 0.6 mm');
 assert.match(formatDuration(std.minutes), /h|min/);
});

test('mouthpiece and membrane retaining cap meshes are watertight, parametric, and STL-exportable', () => {
 const d = design({...defaults, note: 'C2', seatLength: 10, headChamberGap: 3.8, headMembraneClearance: 0.5});
 const spec = mouthpieceSpec(d);
 assert.ok(spec.socketIR * 2 > d.p.seatResolved);
 assert.ok(spec.capIR > spec.cupOR);

  const mp = mouthpieceMesh(d, {smooth: true});
  const cap = membraneCapMesh(d, {smooth: true});

  assert.equal(invalidEdgeCount(mp.positions), 0, 'Mouthpiece mesh must be watertight with consistent winding');
  assert.equal(invalidEdgeCount(cap.positions), 0, 'Membrane cap mesh must be watertight with consistent winding');
 assert.ok(mp.volume > 4000 && mp.volume < 40000, `Unexpected mouthpiece volume: ${mp.volume}`);
 assert.ok(cap.volume > 1500 && cap.volume < 20000, `Unexpected cap volume: ${cap.volume}`);
 assert.ok(mp.bounds[4] >= -0.5 && mp.bounds[4] <= 0.5, 'Mouthpiece print orientation rests on z = 0');
 assert.ok(cap.bounds[4] >= -0.5 && cap.bounds[4] <= 0.5, 'Cap print orientation rests flat on z = 0');

 // Assembled preview positions both parts on top of the bass tube inlet.
  const mpAsm = mouthpieceMesh(d, {smooth: true, assembled: true});
  const capAsm = membraneCapMesh(d, {smooth: true, assembled: true});
 assert.ok(mpAsm.bounds[5] > d.inlet, 'Assembled mouthpiece rises above tube inlet');
 assert.ok(capAsm.bounds[5] > d.inlet - spec.socketDepth + spec.totalH, 'Assembled cap seats on top of mouthpiece chamber');

 // Binary STL export produces valid buffers.
 const mpBuf = stl(mp.positions);
 const capBuf = stl(cap.positions);
 assert.equal(mpBuf.byteLength, 84 + mp.triangles * 50);
 assert.equal(capBuf.byteLength, 84 + cap.triangles * 50);
});
