import test from 'node:test';
import assert from 'node:assert/strict';
import {fieldClock} from '../src/field-view.js';
import {prepareField, sampleField} from '../src/acoustic-field.js';
import {synthesizePhysical, boreTransfer} from '../src/physical-audio.js';
import {spatialPressure} from '../src/wave-preview.js';
import {instrumentWaveRoute} from '../src/instrument-wave.js';
import {defaults, design} from '../src/design.js';
import {analyzePhysicalImpedance, buildAcousticSections} from '../src/physical-audio.js';

const radius = 0.006;
const c0 = 343;
const cylinder = len => ({kind: 'cyl', len, r: radius, rh: radius, lossMul: 1});
const model = sections => ({
 sections, c0, exitRadius: radius, boreRadius: radius,
 inletZ0: 1.204 * c0 / (Math.PI * radius ** 2), endCorrection: 0.6
});

test('spatial TMM pressure follows a quarter-wave and preserves transfer output', () => {
 const bore = model([cylinder(1)]);
 const frequency = c0 / 4;
 const baseline = boreTransfer(bore, frequency);
 const traced = boreTransfer(bore, frequency, 1, [0, 0, 0, 0], () => {});
 assert.deepEqual(traced, baseline);
 const {points, length} = spatialPressure(bore, frequency);
 assert.ok(Math.abs(length - 1) < 1e-12);
 assert.ok(points.length >= 100);
 assert.ok(Math.abs(points[0].re - 1) < 1e-10);
 assert.ok(Math.hypot(points.at(-1).re, points.at(-1).im) < 0.05);
 assert.ok(Math.abs(Math.hypot(points[80].re, points[80].im) - Math.SQRT1_2) < 0.08);
});

test('spatial pressure reacts to open hole on the same TMM path', () => {
 const hole = {kind: 'hole', r: 0.004, wall: 0.004, boreR: radius, open: false};
 const closed = spatialPressure(model([cylinder(.5), hole, cylinder(.5)]), c0 / 4);
 const opened = spatialPressure(model([cylinder(.5), {...hole, open: true}, cylinder(.5)]), c0 / 4);
 assert.equal(closed.holes.length, 1);
 assert.equal(opened.holes[0].open, true);
 assert.ok(Math.abs(closed.points[80].re - opened.points[80].re) > 0.5);
 assert.ok(opened.points.every(point => Number.isFinite(point.re) && Number.isFinite(point.im)));
});

test('folded preview follows actual legs, bends, mouthpiece and slider', () => {
 for (const note of ['C2', 'C1']) {
  const d = design({...defaults, note});
  const acoustic = analyzePhysicalImpedance(d);
  const pressure = spatialPressure(acoustic.model, acoustic.fundamental.frequency);
  const route = instrumentWaveRoute(d, pressure);

  assert.equal(route.pieces.filter(piece => piece.kind === 'line').length, d.n);
  assert.equal(route.pieces.filter(piece => piece.kind === 'turn').length, d.n - 1);
  assert.ok(route.headLength > 0);
  assert.ok(Math.abs(route.length - (route.headLength + d.L)) < 1e-6);
  assert.ok(route.points.every((p,i)=>Number.isFinite(p.acoustic) && (!i || p.acoustic>=route.points[i-1].acoustic)));
  assert.ok(Math.abs(route.points.at(-1).acoustic-pressure.length)<1e-9);
  assert.equal(route.points[0].x,d.segments[0].x);
  assert.equal(route.points.at(-1).z,d.segments.at(-1).z1);
 }
 const slider = design({...defaults, note: 'G2', sliderSteps: 2});
 const at = travel => {
  const model = buildAcousticSections(slider, {travel});
  return instrumentWaveRoute(slider, spatialPressure(model, slider.modes[0]), travel);
 };
 assert.ok(at(slider.slider.travel).length > at(0).length + slider.slider.travel - 1e-6);
});

test('render trace preserves PCM, follows the actual attack and release, and stops',()=>{
 const d=design({holeCount:4});
 let trace;
 const settings={duration:.55,breath:0};
 const plain=synthesizePhysical(d,d.modes,settings);
 const traced=synthesizePhysical(d,d.modes,{...settings,onField:t=>{trace=t;}});
 assert.deepEqual(traced,plain);
 assert.equal(trace.phase.length,plain.length);
 assert.ok(trace.phase.at(-1)>20);
 const field=prepareField(d,trace);
 assert.ok(sampleField(field,0).every(x=>x===0));
 assert.ok(sampleField(field,.22).some(x=>Math.abs(x)>.1));
 assert.ok(sampleField(field,.55).every(x=>x===0));
});

test('impulse is a recorded transient, independent of the phase display setting',()=>{
 const d=design({});
 let field;
 synthesizePhysical(d,d.modes,{duration:.6,excitation:'impulse',onField:t=>{field=prepareField(d,t);}});
 const early=sampleField(field,.001);
 assert.ok(Math.abs(early[0])>.05);
 assert.ok(Math.abs(early.at(-3))<Math.abs(early[0])*.25,'exit follows the inlet after propagation');
 assert.deepEqual(early,sampleField(field,.001));
 assert.ok(sampleField(field,.61).every(x=>x===0));
});

test('the diagnostic pulse carries both signs down the bore and reflects at the outlet',()=>{
 const d=design({});
 let field;
 synthesizePhysical(d,d.modes,{duration:.3,excitation:'impulse',bipolarProbe:true,onField:t=>{field=prepareField(d,t);}});
 const at=time=>Array.from(sampleField(field,time)).filter((_,i)=>i%3===0);
 const early=at(.0032), later=at(.0065);
 assert.ok(Math.min(...early)<-.2 && Math.max(...early)>.2);
 assert.ok(Math.min(...later)<-.15 && Math.max(...later)>.15);
 assert.notEqual(early.indexOf(Math.max(...early)),later.indexOf(Math.max(...later)));
});

test('speed changes preserve position and scale the complete recorded timeline',()=>{
 const clock=fieldClock();
 clock.seek(.001,1);
 clock.rate(10,1.001);
 assert.ok(Math.abs(clock.at(1.001)-.002)<1e-10);
 clock.rate(100,1.011);
 assert.ok(Math.abs(clock.at(1.111)-.004)<1e-10);
 clock.rate(1000,1.111);
 assert.ok(Math.abs(clock.at(2.111)-.005)<1e-10);
 clock.rate(1,2.111);
 assert.ok(Math.abs(clock.at(2.121)-.015)<1e-10);
});

test('C3 field interpolates within a single audio sample during slow review',()=>{
 const d=design({note:'C3'});
 let field;
 synthesizePhysical(d,d.modes,{duration:.4,onField:t=>{field=prepareField(d,t);}});
 const a=sampleField(field,.2), b=sampleField(field,.2+.5/field.sampleRate);
 const c=sampleField(field,.2+1/field.sampleRate);
 assert.notDeepEqual(a,b);
 assert.notDeepEqual(b,c);
 assert.ok(b.every(Number.isFinite));
});
