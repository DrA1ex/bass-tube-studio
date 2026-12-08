import test from 'node:test';
import assert from 'node:assert/strict';
import {design} from '../src/design.js';
import {circularModes,loadedDisk} from '../src/film-modes.js';
import {fft,synthesizePhysical} from '../src/physical-audio.js';
import {referenceHz,referenceProfile} from '../src/reference-profile.js';
import {referenceParams} from '../validation/printed-audio.mjs';

const membrane = {rCup:12.7,rLip:11.2,rInlet:10.204};
const {calibration} = referenceProfile;

function closeTo(actual, expected) {
 assert.ok(Math.abs(actual-expected) < 1e-8, `expected ${expected}, got ${actual}`);
}

test('circular film modes scale with radius and tension and follow the lip and damping', () => {
 const modes = circularModes(membrane,calibration);
 const larger = circularModes(
  {rCup:2*membrane.rCup,rLip:2*membrane.rLip,rInlet:2*membrane.rInlet},calibration);
 const tighter = circularModes(membrane,{...calibration,filmTension:1.44*calibration.filmTension});
 const damped = circularModes(membrane,{...calibration,filmDamping:2*calibration.filmDamping});
 const fullLip = circularModes({...membrane,rLip:membrane.rCup},calibration);
 assert.ok(modes.length > 1);
 for (const [i,mode] of modes.entries()) {
  if (i > 0) assert.ok(mode.hz > modes[i-1].hz);
  closeTo(larger[i].hz,mode.hz/2);
  closeTo(tighter[i].hz,1.2*mode.hz);
  closeTo(larger[i].inner,mode.inner);
  closeTo(larger[i].force,mode.force);
  closeTo(fullLip[i].inner,1);
  assert.ok(Math.abs(fullLip[i].force) < 1e-8);
  assert.ok(damped[i].q < mode.q);
 }
 assert.notEqual(modes[0].inner,fullLip[0].inner);
 assert.notEqual(modes[0].force,fullLip[0].force);
});

test('the common bore load changes the complex inner and face response', () => {
 const modes = circularModes(membrane,calibration);
 const hz = modes[1].hz;
 const free = loadedDisk(modes,hz,[0,0]);
 const reactive = loadedDisk(modes,hz,[0,1.2]);
 const resistive = loadedDisk(modes,hz,[1.2,0]);
 for (const response of [free,reactive,resistive]) {
  assert.ok([...response.face,...response.inner].every(Number.isFinite));
 }
 assert.notDeepEqual(reactive.inner,free.inner);
 assert.notDeepEqual(reactive.face,free.face);
 assert.ok(Math.hypot(...resistive.inner) < Math.hypot(...free.inner));
});

const sampleRate = 44100;
const reference = design(referenceParams);

function render(fingering, options = {}) {
 return synthesizePhysical(reference,reference.fingerings[fingering].modes,{
  fingering, calibration, playingFrequencyHz:referenceHz[fingering],
  duration:.76, sampleRate, brightness:.55, breath:.12, volume:.4, ...options
 });
}

test('field capture leaves reference-profile PCM unchanged', () => {
 let field;
 const fingering = 0;
 const plain = render(fingering);
 const captured = render(fingering,{onField: value => { field = value; }});
 assert.deepEqual(captured,plain);
 assert.equal(field.f0,referenceHz[fingering]);
 assert.equal(field.phase.length,plain.length);
});

function phaseEnvelopeVariation(pcm, pitch) {
 const size = 2 ** Math.ceil(Math.log2(pcm.length));
 const re = new Float64Array(size);
 const im = new Float64Array(size);
 re.set(pcm);
 fft(re,im);
 // Keep positive frequencies in the upper band to recover its analytic envelope.
 for (let bin = 0; bin < size; bin++) {
  const hz = bin * sampleRate / size;
  if (hz < 850 || hz > 3900) re[bin] = im[bin] = 0;
 }
 fft(re,im,true);

 const sums = new Float64Array(30);
 const counts = new Uint32Array(sums.length);
 for (let i = Math.ceil(.18*sampleRate); i < .55*sampleRate; i++) {
  const cycles = i*pitch/sampleRate;
  const bin = Math.floor((cycles%1)*sums.length);
  sums[bin] += Math.hypot(re[i],im[i]);
  counts[bin]++;
 }
 const levels = sums.map((sum,bin) => sum/counts[bin]);
 const mean = levels.reduce((total,level) => total+level,0)/levels.length;
 const variance = levels.reduce((total,level) => total+(level-mean)**2,0)/levels.length;
 return Math.sqrt(variance)/mean;
}

test('reference upper-band envelope spreads across the cycle at measured pitch', () => {
 const variation = referenceHz.map((pitch,fingering) => phaseEnvelopeVariation(render(fingering),pitch));
 const mean = variation.reduce((sum,value) => sum+value,0)/variation.length;
 // The previous renderer concentrated this band in a narrow pulse (mean CV about 1.4).
 assert.ok(mean < 1,`mean envelope variation ${mean.toFixed(3)}, per note ${variation.map(x => x.toFixed(3)).join(', ')}`);
});

test('rear pressure acts on the valve independently of listening balance and field capture',()=>{
 const settings={...calibration,feedback:.5};
 for(const i of referenceHz.keys()){
  let old,field,other;
  render(i,{onField:x=>old=x});
  const pcm=render(i,{calibration:settings,onField:x=>field=x});
  assert.equal(field.feedbackFallback,false);
  assert.deepEqual(pcm,render(i,{calibration:settings}));
  assert.ok(pcm.every(x=>Number.isFinite(x)&&Math.abs(x)<.981));
  assert.equal(field.f0,old.f0);
  assert.notDeepEqual(field.fullOpening,old.fullOpening);
  render(i,{calibration:{...settings,emissionBalance:1.4},onField:x=>other=x});
  assert.deepEqual(field.fullOpening,other.fullOpening);
  assert.deepEqual(field.fullPressure,other.fullPressure);
 }
 for(const key of ['modalRadiation','contactResponse']){
  const off={...settings,[key]:0};
  assert.deepEqual(render(1,{calibration:off}),render(1,{calibration:{...off,feedback:0}}));
 }
});
