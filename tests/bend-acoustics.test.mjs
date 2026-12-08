import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bendAcousticRatios} from '../src/bend-acoustics.js';
import {design, defaults} from '../src/design.js';
import {instrumentWaveRoute} from '../src/instrument-wave.js';
import {buildAcousticSections, inputImpedance} from '../src/physical-audio.js';
import {readProject} from '../src/project.js';
import {spatialPressure} from '../src/wave-preview.js';

const bending = model => model.sections.filter(section => section.lossMul > 1);
const close = (actual, expected, tolerance = 1e-12) => {
 assert.ok(Math.abs(actual - expected) < tolerance, `${actual} ≈ ${expected}`);
};

test('circular returns match analytic mass and preserve volume and hydraulic radius', () => {
 const d = design({...defaults, bendCorrection: 1.5});
 const legacy = buildAcousticSections(d);
 const solved = buildAcousticSections(d, {calibration:{bend3d:1}});
 assert.equal(solved.bend3dSource, 'geometry');
 assert.equal(legacy.bend3dSource, null);
 const a = d.p.a / 1000;
 const roundRatio = (1 + Math.sqrt(1 - (d.p.a / d.p.R)**2))/2;
 const nominalLength = Math.PI*d.p.R/1000;
 const correction = d.p.bendCorrection/1000;
 for (const section of bending(solved)) {
  close(section.len * (section.r/a)**2, nominalLength + correction);
  close(section.len / (section.r/a)**2, nominalLength * roundRatio + correction);
  assert.equal(section.rh, a);
 }
});

test('shaped returns resolve clipping, roof orientation and Ritz convergence', () => {
 const p = {R:9.25, a:7.75, fdm:true, fdmAngle:60};
 const lower = bendAcousticRatios(p, -1), upper = bendAcousticRatios(p, 1);
 assert.equal(lower.clipped, true);
 assert.equal(upper.clipped, false);
 assert.ok(lower.massRatio < upper.massRatio);
 assert.ok(lower.volumeRatio < 1 && upper.volumeRatio > 1);
 for (const sign of [-1, 1]) {
  const ratio = bendAcousticRatios(p, sign);
  const finer = bendAcousticRatios(p, sign, {order:24, harmonics:7, powers:8});
  close(ratio.volumeRatio, finer.volumeRatio, 1e-6);
  close(ratio.massRatio, finer.massRatio, .006);
 }
 const d = design({...defaults, fdm:true, fdmAngle:60});
 const geometric = buildAcousticSections(d, {calibration:{bend3d:1}});
 const legacy = buildAcousticSections(d);
 assert.equal(geometric.bend3dSource, 'geometry');
 assert.deepEqual(bending(geometric).map(s => s.rh), bending(legacy).map(s => s.rh));
});

test('CAD returns reproduce independently assembled impedance and keep the physical route', () => {
 const raw = JSON.parse(readFileSync(new URL('../examples/PE-original-cad.json', import.meta.url)));
 const {params, audio} = readProject(raw);
 const d = design(params);
 const {sections:cadReturns} = d.p.acousticReturns;
 for (let fingering = 0; fingering < d.fingerings.length; fingering++) {
  const legacy = buildAcousticSections(d, {fingering, calibration:{...audio.calibration, bend3d:0}});
  const actual = buildAcousticSections(d, {fingering, calibration:audio.calibration});
  assert.equal(actual.bend3dSource, 'cad');

  const legacyPressure = spatialPressure(legacy, 75);
  const actualPressure = spatialPressure(actual, 75);
  const legacyRoute = instrumentWaveRoute(d, legacyPressure);
  const actualRoute = instrumentWaveRoute(d, actualPressure);
  assert.equal(actualRoute.length, legacyRoute.length);
  assert.deepEqual(actualRoute.points.map(p => p.s), legacyRoute.points.map(p => p.s));
  close(actualRoute.points.at(-1).acoustic, actualPressure.length);
  assert.ok(actualRoute.points.every((p, i, points) => i === 0 || p.acoustic >= points[i-1].acoustic));
  for (const [s, x] of actual.fieldAnchors) {
   assert.ok(actualRoute.anchors.some(([routeS, routeX]) => routeS === s + actualRoute.headLength && routeX === x*1000));
  }

  // Assembly used by validation/pe-return-pitch.mjs before Studio integration.
  const indexes = legacy.sections.flatMap((s, i) => s.lossMul > 1 ? [i] : []);
  for (const [i, index] of indexes.entries()) {
   const s = legacy.sections[index];
   const {nominalLength, massLength, volumeLength} = cadReturns[i];
   const stub = (nominalLength - s.len * 1000) / 2;
   legacy.sections[index-1].len -= stub/1000;
   legacy.sections[index+1].len -= stub/1000;
   s.len = Math.sqrt(massLength * volumeLength) / 1000;
   s.r *= Math.pow(volumeLength / massLength, .25);
   s.rh = s.r;
  }
  for (const f of [60, 67, 75, 120, 375, 750]) {
   const expected = inputImpedance(legacy, f);
   const measured = inputImpedance(actual, f);
   for (let i = 0; i < 2; i++) close(measured[i] / actual.inletZ0, expected[i] / actual.inletZ0, 1e-10);
  }
 }
});
