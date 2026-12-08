import assert from 'node:assert/strict';
import test from 'node:test';
import {prepareField} from '../src/acoustic-field.js';
import {cyl, design, front, mul} from '../src/design.js';
import {instrumentWaveRoute} from '../src/instrument-wave.js';
import {analyzePhysicalImpedance, buildAcousticSections, synthesizePhysical} from '../src/physical-audio.js';
import {modalProperties} from '../src/physics.js';
import {freezePrintForecast, matchPrintForecast, parsePrintCheck, printCheckJSON} from '../src/print-check.js';
import {returnSliderPath} from '../src/return-slider-path.js';
import {sliderModes} from '../src/slider.js';
import {spatialPressure} from '../src/wave-preview.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} should equal ${b}`);

function nominalResidual(d, travel, frequency) {
 const p = d.p;
 const k = 2 * Math.PI * frequency / (p.speed * 1000);
 let transfer = front(p, frequency);
 let cursor = 0;
 for (const segment of returnSliderPath(d, travel)) {
  const turn = segment.kind === 'turn';
  const length = turn ? Math.PI * p.R : Math.abs(segment.z1 - segment.z0);
  const remaining = Math.max(0, cursor + length - Math.max(cursor, p.joint));
  cursor += length;
  transfer = mul(transfer, cyl(k, remaining + (turn ? p.bendCorrection : 0), segment.radius ?? p.a));
 }
 return mul(transfer, cyl(k, p.endCorrection * p.a, p.a))[3];
}

test('moving U returns extend the physical path on both sides and leave the outlet fixed', () => {
 for (const sliderKind of ['u', 'uu', 'uauto']) {
  const d = design({note: 'C2', sliderKind, sliderSteps: 2, fdm: sliderKind === 'uu', bendCorrection: 1.5});
  assert.ok(d.slider.returns.length > 0);
  const home = buildAcousticSections(d);
  let previousPitch = Infinity;
  for (const fraction of [0, .37, 1]) {
   const travel = fraction * d.slider.travel;
   const extension = 2 * travel * d.slider.returns.length;
   const options = {travel, calibration: {bend3d: 1}};
   const model = buildAcousticSections(d, {travel});
   const narrow = model.sections.filter(section => Math.abs(section.r * 1000 - d.slider.inner) < 1e-8);
   assert.equal(narrow.length, d.slider.returns.length * 2);
   for (const section of narrow) near(section.len * 1000, d.slider.tenon + d.slider.web);
   const middleRadii = Array.from({length: d.slider.taperSteps}, (_, i) =>
    d.slider.inner + (d.p.a - d.slider.inner) * (i + .5) / d.slider.taperSteps);
   const tapers = model.sections.filter(section => middleRadii.some(r => Math.abs(section.r * 1000 - r) < 1e-8));
   assert.equal(tapers.length, narrow.length * d.slider.taperSteps);
   for (const section of tapers) near(section.len * 1000, d.slider.taper / d.slider.taperSteps);
   near((model.totalLength - home.totalLength) * 1000, extension);
   near(model.exitRadius * 1000, d.p.a);
   assert.deepEqual(model.exitPath, home.exitPath);

   const modes = sliderModes(d, travel);
   for (const mode of modes.slice(0, 3)) near(nominalResidual(d, travel, mode), 0);
   const analysis = analyzePhysicalImpedance(d, modes, options);
   assert.ok(analysis.soundingFrequency < previousPitch);
   previousPitch = analysis.soundingFrequency;
   assert.ok(modalProperties(d, modes, {travel}).every(mode => Number.isFinite(mode.Q) && mode.Q > 0));

   const pressure = spatialPressure(analysis.model, analysis.soundingFrequency);
   const route = instrumentWaveRoute(d, pressure, travel);
   near(route.length, route.headLength + d.L + extension);
   near(route.points.at(-1).z, d.segments.at(-1).z1);
   near(route.points.at(-1).acoustic, pressure.length);
   const turns = route.pieces.filter(piece => piece.kind === 'turn');
   assert.equal(turns.length, d.n - 1);
   for (const spec of d.slider.returns) {
    near(turns[spec.column].points[0].z, spec.z - travel);
   }
   assert.ok(route.points.every((point, index) => Number.isFinite(point.acoustic)
    && (!index || point.acoustic >= route.points[index - 1].acoustic)));
  }
 }
});

test('moving returns show their narrow legs in the field and preserve a frozen print forecast', () => {
 const d = design({note: 'C2', sliderKind: 'u', sliderSteps: 2, height: 350});
 const travel = d.slider.travel * .61;
 let trace;
 synthesizePhysical(d, sliderModes(d, travel), {travel, duration: .3, onField: field => { trace = field; }});
 const field = prepareField(d, trace);
 assert.ok(field.samples.some(sample => sample.radius === d.slider.inner));
 assert.equal(field.samples.at(-1).radius, d.p.a);
 assert.equal(field.travel, travel);

 const original = freezePrintForecast({design: d, travel});
 const {forecast} = parsePrintCheck(printCheckJSON(original));
 assert.equal(forecast.travel, travel);
 assert.deepEqual(forecast.geometry.slider, d.slider);
 assert.ok(forecast.rows[0].predictedHz < freezePrintForecast({design: d}).rows[0].predictedHz);
 const rebuilt = design(forecast.project.params);
 assert.deepEqual(matchPrintForecast(forecast, {design: rebuilt, travel}), {geometry: true, profile: true, travel: true});
});
