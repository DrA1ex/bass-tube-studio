import test from 'node:test';
import assert from 'node:assert/strict';
import {design, normalize} from '../src/design.js';
import {analyzePhysicalImpedance, buildAcousticSections, boreTransfer, synthesizePhysical} from '../src/physical-audio.js';
import {prepareField, sampleField} from '../src/acoustic-field.js';
import {holeResponse} from '../src/holes.js';
import {mesh} from '../src/mesh.js';
import {noteSound, playableNotes} from '../src/playback.js';
import {projectJSON, readProject} from '../src/project.js';
import {whistleHeadMesh, whistleLidMesh} from '../src/whistle-head.js';

const close = (actual, expected, tolerance = 1e-6) => {
 assert.ok(Math.abs(actual - expected) < tolerance, `${actual} ≠ ${expected}`);
};

test('whistle fundamental agrees with upstream in a straight and a tapered bore', () => {
 const upstream = {
  19.5: {side: [129.6149340588733, 65.0360257868797], axial: [129.66393225720955, 65.0606980273148]},
  30: {side: [124.64145651368946, 62.648537170677656], axial: [124.76551678840562, 62.71253853015344]}
 };
 for (const [outer, values] of Object.entries(upstream)) {
  for (const [whistleHead, frequencies] of Object.entries(values)) {
   for (const [i, termination] of ['open', 'stopped'].entries()) {
    const d = design({source: 'whistle', mode: 'length', length: 1306, outer: Number(outer),
     whistleHead, termination, whistleWindow: 12, whistleFlue: 1});
    close(d.frequency, frequencies[i]);
    close(d.p.whistle.neck, whistleHead === 'side' ? 12.5 : 12);
   }
  }
 }
});

test('inverse tuning includes the window inertance and preserves the stopped air path', () => {
 for (const termination of ['open', 'stopped']) {
  const d = design({source: 'whistle', note: 'D3', termination, whistleMouthCorrection: 18});
  const k = 2 * Math.PI * d.frequency / (d.p.speed * 1000);
  const outlet = termination === 'open' ? d.p.a * d.p.endCorrection : 0;
  const targetPhase = termination === 'open' ? Math.PI : Math.PI / 2;
  close(k * (d.L + d.p.whistle.neck + outlet) + Math.atan(k * 18), targetPhase);
  const actualPath = d.segments.reduce((sum, s) => sum + (s.kind === 'line' ? Math.abs(s.z1 - s.z0) : Math.PI * d.p.R), 0);
  close(actualPath, d.L);
  close(d.segments.at(-1).z1, termination === 'open' ? 0 : d.p.floor);
 }
 const auto = normalize({source: 'whistle', mode: 'length', length: 500, termination: 'stopped'});
 assert.equal(auto.whistle.window, 8);
 assert.equal(auto.whistle.flue, 0.7);
});

test('whistle parameters round trip and incompatible active controls are rejected', () => {
 const raw = {source: 'whistle', termination: 'stopped', whistleHead: 'axial', whistleAzimuth: 37,
  whistleResume: {count: 19, holeCount: 2, holeOverrides: [{column: 2, angle: 195}, {}]}};
 const {params} = readProject(JSON.parse(projectJSON(raw)));
 assert.equal(params.termination, 'stopped');
 assert.equal(params.whistleHead, 'axial');
 assert.equal(params.whistleAzimuth, 37);
 assert.equal(params.whistleResume.count, 19);
 assert.deepEqual(params.whistleResume.holeOverrides, raw.whistleResume.holeOverrides);
 const active = readProject(JSON.parse(projectJSON({...raw, holeCount: 1, holeOverrides: [{diameter: 5}]}))).params;
 assert.deepEqual(active.holeOverrides, [{diameter: 5}]);
 assert.equal(Object.hasOwn(active.whistleResume, 'holeOverrides'), false);
 assert.throws(() => design({...raw, sliderSteps: 2}), /Turn off the slider and drone/);
 assert.throws(() => design({...raw, droneNote: 'D2'}), /Turn off the slider and drone/);
 assert.throws(() => design({source: 'membrane', termination: 'stopped'}), /outlet is available/);
 assert.equal(readProject({version: 1, params: {note: 'D3'}}).params.source, 'membrane');
 assert.equal(normalize({source: 'whistle'}).whistle.cover, 'separate');
 assert.equal(readProject({version: 1, params: raw}).params.whistleCover, 'separate');
 assert.equal(readProject(JSON.parse(projectJSON({...raw, whistleCover: 'integrated'}))).params.whistleCover, 'integrated');
 assert.throws(() => normalize({source: 'whistle', whistleCover: 'other'}), /whistle cover type/);
});

function isSolid(positions, [x, y, z]) {
 // Cast a vertical ray with off-grid transverse coordinates so a shared
 // triangle edge contributes at most one surface crossing.
 let crossings = 0;
 for (let i = 0; i < positions.length; i += 9) {
  const ax = positions[i], ay = positions[i + 1], az = positions[i + 2];
  const bx = positions[i + 3], by = positions[i + 4], bz = positions[i + 5];
  const cx = positions[i + 6], cy = positions[i + 7], cz = positions[i + 8];
  if (x < Math.min(ax, bx, cx) || x > Math.max(ax, bx, cx) || y < Math.min(ay, by, cy) || y > Math.max(ay, by, cy)) continue;
  const det = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  if (Math.abs(det) < 1e-12) continue;
  const u = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / det;
  const v = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / det;
  if (u >= 0 && v >= 0 && u + v <= 1 && az + u * (bz - az) + v * (cz - az) > z) crossings++;
 }
 return crossings % 2 === 1;
}

test('folded FDM whistle bodies keep the stopped floor and drill the playable holes', () => {
 for (const termination of ['open', 'stopped']) {
  const d = design({source: 'whistle', note: 'D3', termination, holeCount: 2, layout: 'dense', fdm: true, fdmAngle: 60});
  const {positions} = mesh(d, 0.5);
  const [x, y] = d.cols.at(-1);
  assert.ok(d.n > 1 && d.p.denseTrim);
  assert.equal(isSolid(positions, [x + 0.137, y + 0.271, 1]), termination === 'stopped');
  assert.equal(isSolid(positions, [x + 0.137, y + 0.271, d.p.floor + 0.5]), false);
  for (const h of d.holes) {
   const r = d.p.a + d.p.wall / 2;
   const sample = [h.x + h.ux * r + 0.037, h.y + h.uy * r + 0.019];
   assert.equal(isSolid(positions, [...sample, h.z + 0.017]), false);
   assert.equal(isSolid(positions, [...sample, h.z + h.diameter / 2 + 0.75]), true);
  }
 }
});

test('printed end caps and integral whistle heads retain their air passages', () => {
 for (const termination of ['open', 'stopped']) {
  const d = design({source: 'whistle', termination, mode: 'length', length: 100, count: 1});
  const {positions} = mesh(d, 0.4);
  assert.equal(isSolid(positions, [0.137, 0.271, 1]), termination === 'stopped');
  assert.equal(isSolid(positions, [0.137, 0.271, 7]), false);
 }
 const dims = {source: 'whistle', whistleFlue: 1, whistleWindow: 12};
 for (const [termination, whistleFlue] of [['open', 0], ['stopped', 0.8], ['stopped', 1], ['stopped', 1.3]]) {
  const stopped = termination === 'stopped';
  const side = design({source: 'whistle', whistleCover: 'integrated', note: stopped ? 'A2' : 'C2', termination, whistleFlue,
   whistleWindow: stopped ? 12 : 0});
  const h = side.p.whistle, first = side.segments[0];
  const {positions} = whistleHeadMesh(side, {assembled: true});
  const solid = (x, y, z) => isSolid(positions, [x + first.x, y + first.y, z + first.z0]);
  assert.equal(h.flue, whistleFlue || 1.7);
  assert.equal(h.window, stopped ? 12 : 20.5);
  for (const x of [h.inlet + 0.313, (h.inlet + h.start) / 2 + 0.137, h.start - 0.313]) {
   assert.equal(solid(x, 0.271, h.chamber - 0.2), true);
   assert.equal(solid(x, -h.width / 2 + 0.2, h.chamber + h.flue / 2), false);
   assert.equal(solid(x, h.width / 2 - 0.2, h.chamber + h.flue - 0.15), false);
   assert.equal(solid(x, 0.271, h.chamber + h.flue + 0.15), true);
  }
  assert.equal(solid(0.137, 0.271, h.top - 0.2), false);
  assert.equal(solid(0.137, 0.271, h.chamber - 1), false);
  assert.equal(solid(h.end + 0.09, 0.271, h.edgeCenter), true);
 }

 const axial = design({...dims, whistleHead: 'axial'});
 const a = axial.p.whistle, n = whistleHeadMesh(axial);
 const zAxial = a.socketDepth;
 assert.equal(isSolid(n.positions, [0.137, 0.271, zAxial + a.cupRim - 1.35]), true);
 assert.equal(isSolid(n.positions, [12.13, 0.217, zAxial + a.cupRim - 2]), false);
 assert.equal(isSolid(n.positions, [7.03, 0.271, zAxial + a.windowTop + a.windway / 2]), false);
 assert.equal(isSolid(n.positions, [10.137, 0.271, zAxial + a.chamber + a.window / 2]), false);
 assert.equal(isSolid(n.positions, [16.4, 0.271, zAxial + a.cupRim - 0.13]), true);
 assert.throws(() => whistleLidMesh(axial), /side whistle head/);
});

test('printable whistle roofs keep the seat, axial flue and assembled placement', () => {
 const side = design({source: 'whistle', note: 'C2'});
 const sideIntegrated = design({...side.p, whistleCover: 'integrated'});
 const axial = design({source: 'whistle', note: 'A2', termination: 'stopped', whistleHead: 'axial', whistleAzimuth: 37});
 close(side.frequency, sideIntegrated.frequency);
 assert.deepEqual(side.segments, sideIntegrated.segments);

 for (const d of [side, sideIntegrated, axial]) {
  const h = d.p.whistle, first = d.segments[0];
  const printed = whistleHeadMesh(d), assembled = whistleHeadMesh(d, {assembled: true});
  const c = Math.cos(h.azimuth || 0), s = Math.sin(h.azimuth || 0);
  const solid = (x, y, z) => isSolid(assembled.positions, [c * x - s * y + first.x, s * x + c * y + first.y, first.z0 + z]);
  const seat = d.p.seatResolved / 2;

  // The tenon can reach the mating plane. The tapered seat meets the
  // outside of the tenon there and continues down to the bore diameter.
  for (const angle of [0.19, 1.57, 3.27, 4.89]) {
   const x = Math.cos(angle), y = Math.sin(angle);
   assert.equal(solid((seat - 0.1) * x, (seat - 0.1) * y, -0.3), false);
   assert.equal(solid((seat + 0.13) * x, (seat + 0.13) * y, -0.3), false);
   assert.equal(solid((seat - 0.1) * x, (seat - 0.1) * y, 0.25), true);
   assert.equal(solid((seat - 0.85) * x, (seat - 0.85) * y, 0.18), false);
   assert.equal(solid((h.bore - 0.3) * x, (h.bore - 0.3) * y, 1.8), false);
  }

  const integrated = h.cover === 'integrated';
  const tilt = integrated ? 50 * Math.PI / 180 : 0;
  const pc = Math.cos(tilt), ps = Math.sin(tilt);
  const lift = integrated ? h.socketOR * ps - 0.65 : 0;
  for (const i of [0, Math.floor(printed.triangles / 2) * 9, printed.positions.length - 3]) {
   close(assembled.positions[i], printed.positions[i] + first.x, 3e-5);
   const y = printed.positions[i + 1], z = printed.positions[i + 2] - lift;
   close(assembled.positions[i + 1], y * pc + z * ps + first.y, 3e-5);
   close(assembled.positions[i + 2], -y * ps + z * pc + first.z0 - h.socketDepth, 3e-5);
  }

  if (h.axial) {
   for (const y of [-h.width / 2 + 0.28, 0.137, h.width / 2 - 0.28]) {
    assert.equal(solid(h.bore - h.flue / 2, y, h.windowTop + 1), false);
    assert.equal(solid(h.bore - h.flue / 2, y, h.windowTop - 0.2), false);
    const rim = Math.sqrt(h.socketOR ** 2 - y ** 2);
    assert.equal(solid(rim - 0.25, y, h.windowTop - 0.25), false);
   }
   assert.equal(solid(-3.137, 2.071, h.windowTop - 1), true);
   assert.equal(solid(-3.137, 2.071, h.windowTop - 3), false);
   assert.equal(solid(3.43, 3.27, h.roofApex - 4), false);
   assert.equal(solid(4.41, 0.271, h.roofApex - 4), true);
   assert.equal(solid(0.137, 0.271, h.roofApex + 0.85), true);
   for (const x of [-1, 1]) for (const y of [-1, 1]) for (const depth of [1.1, 4.1, 7.1]) {
    const r = (12.11 - depth) * Math.SQRT1_2;
    assert.equal(solid(x * r + 0.061, y * r + 0.037, h.cupRim - 3.5 - depth), false);
   }
  } else {
   const lid = whistleLidMesh(d), fitted = whistleLidMesh(d, {assembled: true});
   close(lid.bounds[4], 0);
   close(printed.bounds[4], 0, integrated ? 3e-5 : 0.02);
   close(fitted.bounds[5], first.z0 + h.top, 3e-5);
   close(fitted.bounds[4], first.z0 + h.chamber + h.flue, 3e-5);
   const roofPoint = [h.inlet + 1.013, 0.271, h.chamber + h.flue + 0.2];
   assert.equal(solid(...roofPoint), integrated);
   assert.equal(isSolid(fitted.positions, [first.x + roofPoint[0], first.y + roofPoint[1], first.z0 + roofPoint[2]]), true);
   assert.equal(solid(0.137, -h.socketIR + 0.25, -h.socketDepth + 0.15), false);
   assert.equal(solid(0.137, -h.socketIR - 0.3, -h.socketDepth + 0.15), true);
   assert.equal(solid(h.end + 1.3, 2.071, h.edgeLow - 0.38), true);
   assert.equal(solid(h.end + 1.3, 2.071, h.edgeLow - 1.5), false);
  }
 }
});

test('stopped whistle radiates at the window, with zero flow at the far cap', () => {
 const d = design({source: 'whistle', termination: 'stopped', note: 'D3'});
 const model = buildAcousticSections(d, {calibration: {complianceMl: 50}});
 assert.equal(model.inletCompliance, 0);
 assert.equal(model.endCorrection, 0);
 close(model.totalLength * 1000, d.L + d.p.whistle.neck);
 const apertures = [];
 let exitFlow;
 boreTransfer(model, d.frequency, 1, [0, 0, 0, 0], (i, p, q, scale, re, im) => {
  if (i === model.sections.length) exitFlow = Math.hypot(re, im);
 }, apertures);
 assert.equal(exitFlow, 0);
 assert.deepEqual(apertures.map(aperture => aperture.window), [true]);
 let trace;
 const samples = synthesizePhysical(d, d.modes, {duration: 0.22, sampleRate: 16000, onField: result => { trace = result; }});
 assert.ok(Math.max(...samples) > 0.1);
 const field = prepareField(d, trace);
 assert.ok(Math.max(...sampleField(field, 0.12)) > 0.1);
});

test('both whistle heads play multiple fingerings with either termination', () => {
 for (const whistleHead of ['side', 'axial']) {
  for (const termination of ['open', 'stopped']) {
   const d = design({source: 'whistle', note: 'D3', whistleHead, termination,
    holeCount: 2, whistleWindow: 12, whistleFlue: 1});
   assert.equal(d.holes.length, 2);
   const notes = playableNotes(d);
   let previous = 0;
   for (const n of notes) {
    assert.ok(Math.abs(n.cents) < 1);
    close(holeResponse(d, d.holes, n.fingering, n.frequency), 0);
    const {model, soundingFrequency} = analyzePhysicalImpedance(d, n.modes, {fingering: n.fingering, points: 2});
    assert.ok(soundingFrequency > previous);
    assert.ok(Math.abs(soundingFrequency / n.frequency - 1) < 0.05);
    const apertures = [];
    boreTransfer(model, soundingFrequency, 1, [0, 0, 0, 0], null, apertures);
    assert.equal(apertures.filter(a => a.hole !== null).length, n.fingering);
    assert.equal(apertures.some(a => a.hole === null && !a.window), termination === 'open');
    previous = soundingFrequency;
   }
  }
 }
});

test('whistle conductance finds a shallow mode and keeps the nominal pitch when no peak exists', () => {
 const raw = {source: 'whistle', note: 'A2', termination: 'stopped', count: 5, holeCount: 4,
  placementResolved: true, resolvedCount: 5, foldOffsets: [0, 0],
  holeOverrides: [
   {column: 1, z: 81.6219, angle: 210, diameter: 8},
   {column: 2, z: 25, angle: 139.1066, diameter: 5},
   {column: 2, z: 39.0038, angle: 139.1066, diameter: 7},
   {column: 2, z: 102.9884, angle: 139.1066, diameter: 8}
  ]};
 const d = design(raw);
 const strong = analyzePhysicalImpedance(d, d.fingerings[0].modes, {fingering: 0}).fundamental;
 assert.ok(strong.Q > 20);
 close(strong.bandwidth, strong.frequency / strong.Q);
 const weak = analyzePhysicalImpedance(d, d.fingerings[3].modes, {fingering: 3});
 const {fundamental: peak, model} = weak;
 close(peak.frequency, 142.68, 0.05);
 const conductance = f => {
  const [r, x] = boreTransfer(model, f);
  return model.inletZ0 * r / (r * r + x * x);
 };
 close(peak.ratio, conductance(peak.frequency));
 close(peak.db, 10 * Math.log10(peak.ratio));
 assert.ok(peak.ratio > conductance(peak.frequency - 0.3));
 assert.ok(peak.ratio > conductance(peak.frequency + 0.3));
 assert.equal(peak.Q, null);
 assert.equal(peak.bandwidth, null);
 close(weak.soundingFrequency, peak.frequency);
 const fallback = analyzePhysicalImpedance(d, d.fingerings[4].modes, {fingering: 4});
 assert.equal(fallback.fundamental, null);
 close(fallback.soundingFrequency, d.fingerings[4].frequency);
});

test('whistle jet pressure and labium geometry change sustained timbre in both playback models', () => {
 const options = {source: 'whistle', note: 'D3', whistleWindow: 12, whistleFlue: 1};
 const sampleRate = 16000;
 function render(patch, model) {
  const d = design({...options, ...patch});
  const [n] = playableNotes(d);
  let frequency = n.frequency;
  const data = noteSound(d, n, {model, duration: 0.65, sampleRate, breath: 0,
   onField: trace => { frequency = trace.f0; }});
  assert.ok(data.at(0) === 0);
  assert.ok(data.at(-1) === 0);
  assert.ok(data.every(value => Number.isFinite(value) && Math.abs(value) <= 1));
  const start = sampleRate * 0.22, count = Math.round(35 * sampleRate / frequency);
  return [1, 2, 3].map(harmonic => {
   let re = 0, im = 0;
   for (let i = 0; i < count; i++) {
    const phase = i * 2 * Math.PI * harmonic * frequency / sampleRate;
    re += data[start + i] * Math.cos(phase);
    im += data[start + i] * Math.sin(phase);
   }
   return Math.hypot(re, im) * 2 / count;
  });
 }
 for (const model of ['simple', 'physical']) {
  const side = render({whistleHead: 'side'}, model);
  const axial = render({whistleHead: 'axial'}, model);
  const stopped = render({whistleHead: 'axial', termination: 'stopped'}, model);
  const pressure = render({whistleHead: 'side', whistlePressure: 70}, model);
  assert.ok(side[0] > 0.01);
  assert.ok(axial[1] > 8 * side[1]);
  assert.ok(stopped[1] < axial[1] / 5);
  assert.ok(Math.abs(side[2] / side[0] - pressure[2] / pressure[0]) > 0.1);
 }
});
