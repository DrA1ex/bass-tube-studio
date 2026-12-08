import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {defaults, design} from '../src/design.js';
import {analyzePhysicalImpedance} from '../src/physical-audio.js';
import {readProject, projectJSON} from '../src/project.js';
import {comparePrintCheck, freezePrintForecast, matchPrintForecast, parsePrintCheck, printCheckJSON} from '../src/print-check.js';

const createdAt = '2026-12-07T07:15:00.000Z';
const draft = () => design({...defaults, holeCount: 2, scale: 'custom', customSteps: [2, 5]});
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} should equal ${b}`);
const detune = (frequency, cents) => frequency * 2 ** (cents / 1200);

test('freezes physical pitches, resolved geometry, model settings and conditions independently of playback', () => {
 const d = draft();
 const audio = {model: 'simple', calibration: {pitchCents: 21, complianceMl: 27}, lossScale: 1.4};
 // Keep Cyrillic material notes through trimming and export.
 const conditions = '\u041f\u042d, normal breath';
 const forecast = freezePrintForecast({design: d, audio, conditions: `  ${conditions}  `, createdAt});
 assert.equal(forecast.source, 'physical-model');
 assert.equal(forecast.createdAt, createdAt);
 assert.equal(forecast.conditions, conditions);
 assert.equal(forecast.project.audio.model, 'simple');
 assert.equal(forecast.project.audio.calibration.pitchCents, 21);
 assert.equal(forecast.project.audio.calibration.lossScale, 1.4);
 assert.deepEqual(forecast.project.params.holeOverrides, d.holes.map(({column, z, angle, diameter}) => ({column, z, angle, diameter})));
 assert.deepEqual(forecast.geometry.segments, d.segments);
 assert.deepEqual(matchPrintForecast(forecast, {design: d, audio}), {geometry: true, profile: true, travel: true});
 const rebuilt = design(forecast.project.params);
 assert.deepEqual(matchPrintForecast(forecast, {design: rebuilt, audio}), {geometry: true, profile: true, travel: true});
 for (const [open, row] of forecast.rows.entries()) {
  const fingering = d.fingerings[open];
  assert.equal(row.targetHz, fingering.target);
  assert.equal(row.predictedHz, analyzePhysicalImpedance(d, fingering.modes, {
   fingering: open, calibration: audio.calibration, lossScale: 1.4
  }).soundingFrequency);
 }
 d.holes[0].diameter += 0.1;
 audio.calibration.pitchCents = 10;
 assert.deepEqual(matchPrintForecast(forecast, {design: d, audio}), {geometry: false, profile: false, travel: true});
 assert.throws(() => { forecast.rows[0].predictedHz = 65; }, TypeError);
});

test('reports signed absolute and interval errors, mean/worst magnitude and repeat spread independently', () => {
 const forecast = freezePrintForecast({design: draft(), createdAt});
 const takes = [[10, 30, -10], [-10, -10, 10]].map(cents => ({
  conditions: 'Normal breath',
  hz: forecast.rows.map((row, open) => detune(row.predictedHz, cents[open]))
 }));
 const result = comparePrintCheck(forecast, takes);
 assert.equal(result.takeCount, 2);
 for (const [open, row] of result.rows.entries()) {
  near(row.measuredHz, detune(row.predictedHz, [0, 10, 0][open]));
  near(row.absoluteCents, [0, 10, 0][open]);
  near(row.spreadCents, [20, 40, 20][open]);
 }
 assert.equal(result.rows[0].fromClosedCents, null);
 assert.equal(result.rows[0].stepCents, null);
 near(result.rows[1].fromClosedCents, 10);
 near(result.rows[1].stepCents, 10);
 near(result.rows[2].fromClosedCents, 0);
 near(result.rows[2].stepCents, -10);
 near(result.summary.absolute.mean, 80 / 6);
 near(result.summary.absolute.worst, 30);
 near(result.summary.fromClosed.mean, 15);
 near(result.summary.fromClosed.worst, 20);
 near(result.summary.step.mean, 20);
 near(result.summary.step.worst, 40);
 near(result.summary.spread.mean, 80 / 3);
 near(result.summary.spread.worst, 40);
});

test('round-trips frozen pitches and takes and validates order and measurements', () => {
 const forecast = freezePrintForecast({design: draft(), createdAt});
 const take = {conditions: 'Microphone 30 cm', hz: [62, 70, 81]};
 assert.deepEqual(parsePrintCheck(printCheckJSON(forecast, [take])), {forecast, takes: [take]});
 assert.deepEqual(parsePrintCheck(printCheckJSON(forecast)), {forecast, takes: []});
 assert.equal(comparePrintCheck(forecast).rows[0].measuredHz, null);
 assert.equal(comparePrintCheck(forecast, [take]).summary.spread, null);
 assert.throws(() => comparePrintCheck(forecast, [{hz: [62, 70]}]), /3 positive frequencies/);
 assert.throws(() => comparePrintCheck(forecast, new Array(1)), /Take 1/);
 assert.throws(() => printCheckJSON(forecast, [{hz: [62, null, 81]}]), /3 positive frequencies/);
 const invalid = JSON.parse(printCheckJSON(forecast));
 const missingSegment = structuredClone(invalid);
 missingSegment.forecast.geometry.segments.pop();
 assert.throws(() => parsePrintCheck(JSON.stringify(missingSegment)), /geometry/);
 invalid.forecast.rows.reverse();
 assert.throws(() => parsePrintCheck(JSON.stringify(invalid)), /fingering 0/);
 invalid.version = 2;
 assert.throws(() => parsePrintCheck(JSON.stringify(invalid)), /Unknown print validation format/);
});

test('imports prior Studio proposals with measured provenance and no recalculation of the stored after pitches', () => {
 const d = draft();
 const project = JSON.parse(projectJSON(d.p, {}));
 const rows = [61, 71, 79].map((after, open) => ({open, target: after + 1, before: after - 1, after}));
 const conditions = 'Trial project \u0422\u0435\u0441\u0442';
 project.forecast = {created: createdAt, conditions, options: {measuredHz: [60, null, null]}, rows};
 const {forecast, takes} = parsePrintCheck(JSON.stringify(project));
 assert.equal(forecast.source, 'measurement-assisted-tuning');
 assert.equal(forecast.conditions, conditions);
 assert.deepEqual(forecast.rows.map(row => row.predictedHz), [61, 71, 79]);
 assert.deepEqual(takes, []);
 assert.deepEqual(matchPrintForecast(forecast, {design: d}), {geometry: true, profile: true, travel: true});
 project.forecast.options.measuredHz = null;
 assert.equal(parsePrintCheck(JSON.stringify(project)).forecast.source, 'tuning-proposal');
 assert.throws(() => parsePrintCheck(JSON.stringify({...project, format: 'arbitrary'})), /Unknown print validation format/);
});

test('handles a single pitch, exact slider travel and CAD-based returns', () => {
 const slider = design({...defaults, note: 'G2', sliderSteps: 2});
 const travel = slider.slider.travel;
 const forecast = freezePrintForecast({design: slider, travel, createdAt});
 assert.deepEqual(forecast.rows.map(row => row.open), [0]);
 assert.ok(forecast.rows[0].predictedHz < freezePrintForecast({design: slider}).rows[0].predictedHz);
 assert.equal(matchPrintForecast(forecast, {design: slider, travel: 0}).travel, false);
 assert.equal(comparePrintCheck(forecast, [{hz: [71]}]).summary.fromClosed, null);
 assert.throws(() => freezePrintForecast({design: slider, travel: travel + 1}), /slider/);
 const raw = JSON.parse(readFileSync(new URL('../examples/PE-original-cad.json', import.meta.url)));
 const {params, audio} = readProject(raw);
 assert.equal(freezePrintForecast({design: design(params), audio}).bendSource, 'cad');
});
