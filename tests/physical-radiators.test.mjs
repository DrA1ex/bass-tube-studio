import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults, design} from '../src/design.js';
import {analyzePhysicalRadiators, boreTransfer, buildAcousticSections, synthesizePhysical} from '../src/physical-audio.js';
import {radiatorSpectrum} from '../src/physical-radiators.js';
import {referenceProfile} from '../src/reference-profile.js';

const instrument = () => design({...defaults, holeCount: 3, scale: 'custom', customSteps: [2, 5, 7]});
const near = (a, b, tol = 1e-12) => assert.ok(Math.abs(a - b) < tol, `${a} should equal ${b}`);
const sum = (items, read) => items.reduce((total, item) => total + read(item), 0);

test('phase- and loss-aware aperture transfers sum to the production bore transfer with inlet compliance', () => {
 const d = instrument();
 const model = buildAcousticSections(d, {fingering: 2, calibration: referenceProfile.calibration});
 for (const frequency of [62, 440, 1900, 9200]) {
  const apertures = [];
  const result = boreTransfer(model, frequency, 2.5, [], null, apertures);
  assert.deepEqual(result, boreTransfer(model, frequency, 2.5));
  assert.deepEqual(apertures.map(aperture => aperture.hole).sort(), [1, 2, null]);
  near(sum(apertures, aperture => aperture.re), result[2]);
  near(sum(apertures, aperture => aperture.im), result[3]);
 }
});

test('diagnostic harmonics sum coherently to the production full-pressure spectrum, including film recoil', () => {
 const d = instrument();
 const modes = d.fingerings[2].modes;
 for (const calibration of [undefined, {...referenceProfile.calibration, feedback: 0.6}]) {
  const result = analyzePhysicalRadiators(d, modes, {fingering: 2, calibration});
  assert.deepEqual(result.sources.map(source => source.id), ['membrane', 'exit', 'hole-1', 'hole-2']);
  assert.equal(result.units, 'model');
  let reduces = false, reinforces = false;
  for (const [i, total] of result.total.harmonics.entries()) {
   const parts = result.sources.map(source => source.harmonics[i]);
   assert.equal(total.frequencyHz, result.fundamentalHz * total.order);
   near(sum(parts, part => part.re), total.re);
   near(sum(parts, part => part.im), total.im);
   near(Math.hypot(total.re, total.im), total.rms);
   const independentPower = sum(parts, part => part.rms ** 2);
   reduces ||= total.rms ** 2 < independentPower - 1e-9;
   reinforces ||= total.rms ** 2 > independentPower + 1e-9;
  }
  assert.ok(reduces && reinforces);
  near(result.total.rms, Math.sqrt(sum(result.total.harmonics, harmonic => harmonic.rms ** 2)));
 }
});

test('rotating a radiating hole changes its own stationary contribution and leaves other sources unchanged', () => {
 const d = instrument();
 const rotated = structuredClone(d);
 rotated.holes[1].ux *= -1;
 rotated.holes[1].uy *= -1;
 const options = {playingFrequencyHz: 82, calibration: referenceProfile.calibration};
 const closed = d.fingerings[0].modes;
 const closedResult = analyzePhysicalRadiators(d, closed, options);
 assert.deepEqual(closedResult.sources.map(source => source.id), ['membrane', 'exit']);
 assert.deepEqual(closedResult, analyzePhysicalRadiators(rotated, closed, options));
 const modes = d.fingerings[2].modes;
 const a = analyzePhysicalRadiators(d, modes, {...options, fingering: 2});
 const b = analyzePhysicalRadiators(rotated, modes, {...options, fingering: 2});
 assert.equal(a.fundamentalHz, b.fundamentalHz);
 assert.deepEqual(a.sources.slice(0, 3), b.sources.slice(0, 3));
 assert.notDeepEqual(a.sources[3], b.sources[3]);
 assert.ok(Math.abs(a.total.rms - b.total.rms) > 1e-6);
});

test('coherent RMS stays finite for silent and cancelling components', () => {
 const coefficient = value => Float64Array.from({length: 256}, (_, index) => index === 1 ? value : 0);
 const zero = coefficient(0), plus = coefficient(1), minus = coefficient(-1);
 const spectrum = radiatorSpectrum({
  f0: 80, apertures: [null, [{hole: null, re: 1, im: 0}, {hole: 1, re: 0, im: 0}]],
  flowRe: plus, flowIm: zero, boreRe: plus, boreIm: zero,
  filmRe: minus, filmIm: zero, filmProjection: 1, phaseOffset: 0.123
 });
 assert.equal(spectrum.total.rms, 0);
 assert.equal(spectrum.sources[2].rms, 0);
 assert.ok(spectrum.sources[0].rms > 0);
 near(spectrum.sources[0].rms, spectrum.sources[1].rms);
});

test('analysis preserves the inputs and subsequent playback PCM', () => {
 const d = instrument();
 const modes = d.fingerings[2].modes;
 const options = {fingering: 2, calibration: referenceProfile.calibration, duration: 0.08};
 const before = synthesizePhysical(d, modes, options);
 analyzePhysicalRadiators(d, modes, options);
 assert.deepEqual(synthesizePhysical(d, modes, options), before);
});
