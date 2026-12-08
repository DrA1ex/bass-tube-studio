import test from 'node:test';
import assert from 'node:assert/strict';
import {design} from '../src/design.js';
import {audioDefaults, readAudio, projectJSON, readProject} from '../src/project.js';
import {
 physicalCalibrationDefaults, readPhysicalCalibration, validatePhysicalCalibration,
 calibrationProfileJSON, parseCalibrationProfile, listCalibrationProfiles,
 saveCalibrationProfile, deleteCalibrationProfile
} from '../src/physical-calibration.js';
import {
 analyzePhysicalImpedance, buildAcousticSections, inputImpedance, boreTransfer,
 boreReflection, synthesizePhysical, fft
} from '../src/physical-audio.js';
import {spatialPressure} from '../src/wave-preview.js';

function memoryStorage() {
 const values = new Map();
 return {
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, value)
 };
}

test('default physical model and calibration survive project roundtrip and legacy lossScale', () => {
 assert.equal(readAudio().model, 'physical');
 assert.equal(readAudio({model: 'simple'}).model, 'simple');
 const legacy = readAudio({lossScale: 2.4});
 assert.equal(legacy.lossScale, 2.4);
 assert.equal(legacy.calibration.lossScale, 2.4);
 const calibration = {...physicalCalibrationDefaults, filmTension: 1.3, lossScale: 1.8, pitchCents: -24, bend3d: 1};
 const project = readProject(JSON.parse(projectJSON({note: 'C2'}, {model: 'physical', calibration, lossScale: 1})));
 assert.deepEqual(project.audio.calibration, calibration);
 assert.equal(legacy.calibration.bend3d, 0);
 assert.equal(project.audio.lossScale, 1.8);
 assert.equal(readAudio({model: 'simple', calibration}).model, 'simple');
});

test('named browser calibration profiles save, load, delete and validate JSON', () => {
 const storage = memoryStorage();
 const calibration = {...physicalCalibrationDefaults, filmDamping: 1.4, lossScale: 2};
 // The profile name includes the Cyrillic abbreviation for polyethylene.
 const profileName = 'My film \u041f\u042d';
 const saved = saveCalibrationProfile(storage, profileName, calibration);
 assert.deepEqual(saved.calibration, calibration);
 assert.deepEqual(listCalibrationProfiles(storage), [saved]);
 const json = calibrationProfileJSON(saved.name, calibration);
 assert.deepEqual(parseCalibrationProfile(json), saved);
 const old = JSON.parse(json);
 delete old.calibration.complianceMl;
 delete old.calibration.feedback;
 assert.equal(parseCalibrationProfile(JSON.stringify(old)).calibration.feedback,0);
 assert.equal(parseCalibrationProfile(JSON.stringify(old)).calibration.complianceMl, 0,
  'Profiles exported before compliance existed should still import');
 assert.throws(() => parseCalibrationProfile('{broken'), /JSON/);
 assert.throws(() => parseCalibrationProfile(json.replace('"filmDamping": 1.4', '"filmDamping": 90')), /out of range/);
 assert.throws(() => validatePhysicalCalibration({...calibration, pitchCents: Infinity}), /out of range/);
 assert.throws(() => validatePhysicalCalibration({...calibration, bend3d: 0.5}), /out of range/);
 assert.equal(readPhysicalCalibration({bend3d: true}).bend3d, 0);
 assert.deepEqual(readPhysicalCalibration({filmDamping: 90}), physicalCalibrationDefaults);
 assert.equal(deleteCalibrationProfile(storage, profileName), true);
 assert.deepEqual(listCalibrationProfiles(storage), []);
 const denied = {getItem: () => { throw Error('denied'); }, setItem: () => { throw Error('denied'); }};
 assert.deepEqual(listCalibrationProfiles(denied), []);
 assert.throws(() => saveCalibrationProfile(denied, 'X', calibration), /denied/);
});

test('calibration changes the physical response and exposes optional synchronized field traces', () => {
 const d = design({note: 'C2'});
 const shifted = analyzePhysicalImpedance(d, d.modes, {
  points: 32, calibration: {...physicalCalibrationDefaults, pitchCents: 50, lossScale: 2}
 });
 const sameLoss = analyzePhysicalImpedance(d, d.modes, {points: 32, lossScale: 2});
 assert.equal(sameLoss.fundamental.frequency, shifted.fundamental.frequency);
 assert.ok(Math.abs(shifted.soundingFrequency / sameLoss.soundingFrequency - 2 ** (50 / 1200)) < 1e-10);

 const fields = [];
 const pcm = synthesizePhysical(d, d.modes, {
  duration: 0.4, sampleRate: 8000, breath: 0,
  calibration: {...physicalCalibrationDefaults, lossScale: 2, pitchCents: 50},
  onField: field => fields.push(field)
 });
 assert.equal(fields.length, 1);
 const field = fields[0];
 assert.equal(field.lossScale, 2);
 assert.ok(Math.abs(field.f0 - shifted.soundingFrequency) < 1e-8);
 assert.equal(field.phase.length, pcm.length);
 assert.equal(field.envelope.length, pcm.length);
 assert.equal(field.dynamics.length, pcm.length);
 assert.equal(field.softPressure.length, 256);
 assert.equal(field.fullPressure.length, 256);
 assert.equal(field.softOpening.length, 256);
 assert.equal(field.fullOpening.length, 256);
 assert.ok(field.phase[1] > field.phase[0]);
 assert.ok(field.phase.at(-1) > field.f0 * 0.35);

 let impulseField;
 synthesizePhysical(d, d.modes, {duration: 0.2, sampleRate: 8000, excitation: 'impulse', onField: value => { impulseField = value; }});
 assert.equal(impulseField.impulseRate, 22050);
 assert.equal(impulseField.impulsePressure.length, Math.floor(0.2 * impulseField.impulseRate));
 const re = new Float64Array([1, 0, 0, 0]);
 const im = new Float64Array(4);
 fft(re, im); fft(re, im, true);
 assert.ok(Math.abs(re[0] - 1) < 1e-10);
});

test('FDM TMM samples the equal-area roof perimeter along each printed bend', () => {
 const round = buildAcousticSections(design({note: 'C3', count: 3, height: 300, fdm: false}));
 const fdm = buildAcousticSections(design({note: 'C3', count: 3, height: 300, fdm: true, fdmAngle: 60}));
 const shaped = fdm.sections.filter(section => section.kind === 'cyl' && section.rh < section.r * 0.999);
 assert.ok(shaped.length >= 16, 'Roof shape should be sampled along printed turns');
 assert.ok(new Set(shaped.map(section => section.rh.toFixed(7))).size >= 4,
  'Changing FDM cross-section should produce changing hydraulic radius');
 assert.ok(round.sections.every(section => section.kind !== 'cyl' || section.rh === section.r));
});

test('film tension, damping and emission controls measurably change one physical note', () => {
 const d = design({note: 'C2'});
 const settings = {duration: 0.7, sampleRate: 22050, breath: 0};
 const baseline = synthesizePhysical(d, d.modes, {...settings, calibration: physicalCalibrationDefaults});
 const rms = samples => Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
 const baseRms = rms(baseline);
 for (const [key, value, minDifference] of [
  ['filmTension', 1.6, 0.12],
  ['filmDamping', 2.2, 0.12],
  ['emissionBalance', 2, 0.25]
 ]) {
  const changed = synthesizePhysical(d, d.modes, {
   ...settings, calibration: {...physicalCalibrationDefaults, [key]: value}
  });
  const diff = rms(changed.map((sample, index) => sample - baseline[index]));
  assert.ok(diff / baseRms > minDifference, `${key} should audibly change the waveform`);
 }
});

test('effective inlet compliance loads Z and radiation exactly once while retaining bore field flow', () => {
 const d = design({note: 'C2'});
 const bare = buildAcousticSections(d);
 const loaded = buildAcousticSections(d, {calibration: {complianceMl: 75}});
 const f = 75;
 const zb = inputImpedance(bare, f);
 const zl = inputImpedance(loaded, f);
 const hb = boreTransfer(bare, f);
 let inlet;
 const hl = boreTransfer(loaded, f, 1, [0, 0, 0, 0],
  (index, pr, pi, logScale, ur, ui, totalUr, totalUi) => {
   if (index === 0) inlet = {pr, pi, ur, ui, totalUr, totalUi};
  });
 const b = 2 * Math.PI * f * loaded.inletCompliance;
 const dr = 1 - b * zb[1], di = b * zb[0];
 const dd = dr * dr + di * di;
 const divide = (re, im) => [(re * dr + im * di) / dd, (im * dr - re * di) / dd];
 const expectedZ = divide(...zb);
 const expectedH = divide(hb[2], hb[3]);
 for (let i = 0; i < 2; i++) {
  assert.ok(Math.abs((zl[i] - expectedZ[i]) / Math.hypot(...zl)) < 1e-10);
  assert.ok(Math.abs((hl[i] - zl[i]) / Math.hypot(...zl)) < 1e-10);
  assert.ok(Math.abs(hl[i + 2] - expectedH[i]) < 1e-10);
 }
 assert.ok(Math.abs(inlet.totalUr - (inlet.ur - b * inlet.pi)) < 1e-8);
 assert.ok(Math.abs(inlet.totalUi - (inlet.ui + b * inlet.pr)) < 1e-8);
 const bareField = spatialPressure(bare, f);
 const loadedField = spatialPressure(loaded, f);
 assert.ok(Math.abs(loadedField.points[0].re - 1) < 1e-8);
 assert.ok(Math.abs(loadedField.points.at(-1).re - bareField.points.at(-1).re) < 1e-8,
  'At fixed inlet pressure the bore field transfer should not count shunt flow twice');
 const bareReflection = boreReflection(bare);
 const loadedReflection = boreReflection(loaded);
 assert.equal(bareReflection.direct, 0);
 assert.equal(loadedReflection.impulse[0], loadedReflection.direct);
 assert.ok(loadedReflection.direct < -0.05, 'Compliant inlet should have an immediate negative reflection');
 assert.notDeepEqual([...bareReflection.impulse.slice(10, 30)], [...loadedReflection.impulse.slice(10, 30)]);
});

test('large compliance finds the first low peak and frequency override drives the same field trace', () => {
 const d = design({note: 'C5'});
 const calibration = {...physicalCalibrationDefaults, complianceMl: 150};
 const analysis = analyzePhysicalImpedance(d, d.modes, {points: 48, calibration});
 const f = analysis.fundamental.frequency;
 const magnitude = frequency => Math.hypot(...inputImpedance(analysis.model, frequency));
 assert.ok(f < d.modes[0] * 0.4, 'Compliance should move the first peak well below nominal');
 assert.ok(f > analysis.fMin && f < analysis.fMax);
 assert.ok(magnitude(f) > magnitude(f * 0.96) && magnitude(f) > magnitude(f * 1.04));
 assert.ok(analysis.curve.some(point => Math.abs(point.f - f) < 0.05));
 let trace;
 synthesizePhysical(d, d.modes, {
  duration: 0.25, sampleRate: 8000, calibration, playingFrequencyHz: 220,
  onField: value => { trace = value; }
 });
 assert.equal(trace.f0, 220);
 assert.equal(trace.model.inletComplianceMl, 150);
 assert.ok(trace.phase.at(-1) > 50 && trace.phase.at(-1) < 56);
});

test('new projects use thin film without copying the measured bore load, explicit profiles survive', () => {
 const initial = readAudio().calibration;
 assert.deepEqual(initial,audioDefaults.calibration);
 assert.equal(initial.complianceMl,0);
 assert.equal(initial.pitchCents,0);
 assert.ok(initial.modalRadiation > 0 && initial.contactResponse > 0);
 assert.deepEqual(readAudio({calibration:physicalCalibrationDefaults}).calibration,physicalCalibrationDefaults);
});
