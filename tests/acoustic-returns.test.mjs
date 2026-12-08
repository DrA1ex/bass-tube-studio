import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {design} from '../src/design.js';
import {readProject, projectJSON} from '../src/project.js';
import {readApplicableAcousticReturns} from '../src/acoustic-returns.js';
import {refinePhysicalHoles} from '../src/physical-tuning.js';
import {buildAcousticSections} from '../src/physical-audio.js';

const load = name => JSON.parse(readFileSync(new URL(`../examples/${name}.json`, import.meta.url)));

test('CAD project preserves measured returns through a project round trip', () => {
 const raw = load('PE-original-cad');
 const {params, audio} = readProject(raw);
 const restored = readProject(JSON.parse(projectJSON(params, audio)));
 assert.deepEqual(restored.params.acousticReturns, raw.params.acousticReturns);
 assert.equal(restored.audio.calibration.bend3d, 1);
 assert.deepEqual(readApplicableAcousticReturns(design(restored.params)), raw.params.acousticReturns);
 assert.equal(readApplicableAcousticReturns(design(readProject(load('PE-acoustic-analogue')).params)), null);
 raw.params.acousticReturns.sections[0].massLength = -1;
 assert.throws(() => readProject(raw), /CAD return measurements/);
});

test('CAD returns require compatible turn geometry and unobstructed ports', () => {
 const {params, audio} = readProject(load('PE-original-cad'));
 const d = design(params);
 const firstTurn = Math.abs(d.segments[0].z1 - d.segments[0].z0);
 const s = firstTurn - (params.acousticReturns.sections[0].nominalLength - Math.PI * d.p.R) / 2;
 assert.equal(readApplicableAcousticReturns({...d, holes: [{s: s - 2, diameter: 6}]}), null);
 assert.ok(readApplicableAcousticReturns({...d, holes: [{s: s - 4, diameter: 6}]}));
 assert.equal(buildAcousticSections(d, audio).bend3dSource, 'cad');
 const overlapping = {...d, holes: d.holes.map((hole, index) => index ? hole : {...hole, s})};
 assert.equal(buildAcousticSections(overlapping, audio).bend3dSource, 'geometry');
 for (const p of [{a: 8.9}, {R: 10}, {wall: 1.1}, {layout: 'square'}, {fdm: true}, {bendCorrection: .1}]) {
  assert.equal(readApplicableAcousticReturns({...d, p: {...d.p, ...p}}), null);
 }
});

test('physical tuning and its saveable parameters keep the CAD return model', () => {
 const {params, audio} = readProject(load('PE-original-cad'));
 const d = design(params);
 const result = refinePhysicalHoles(d, audio, {maxMoveMm: 12, diameterToleranceMm: .3});
 assert.equal(result.improved, true);
 assert.deepEqual(result.params.acousticReturns, d.p.acousticReturns);
 assert.ok(readApplicableAcousticReturns(result.design));
 assert.ok(readApplicableAcousticReturns(design(readProject(JSON.parse(projectJSON(result.params, audio))).params)));
});
