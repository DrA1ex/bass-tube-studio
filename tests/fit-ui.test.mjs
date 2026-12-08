import assert from 'node:assert/strict';
import test from 'node:test';
import {mountFitUI} from '../src/fit-ui.js';

class Element {
 constructor(tag) {
  this.tagName = tag;
  this.children = [];
  this.dataset = {};
  this.textContent = '';
  this.disabled = false;
 }
 append(child) { this.children.push(child); }
 replaceChildren(...children) { this.children = children; }
 setAttribute(name, value) { this[name] = value; }
}

class FakeWorker {
 static workers = [];
 constructor() { this.terminated = false; FakeWorker.workers.push(this); }
 postMessage(value) { this.request = value; }
 terminate() { this.terminated = true; }
 reply(result) { this.onmessage?.({data: {result}}); }
}

const find = (root, text) => root.children.find(child => child.textContent === text);
const design = {holes: [{}, {}], fingerings: [{}, {}, {}]};
const spectra = [[0, -2, -3, -4, -5, -6], [0, -3, -4, -5, -6, -7], null];
const result = {
 calibration: {pitchCents: 20, complianceMl: 30},
 beforeCents: 100, afterCents: 15, heldOutCents: 22,
 usedTimbre: true, beforeDb: 10, afterDb: 6
};

test('fit proposal requires explicit acceptance and drops stale worker results', () => {
 const oldDocument = globalThis.document, oldWorker = globalThis.Worker;
 globalThis.document = {createElement: tag => new Element(tag)};
 globalThis.Worker = FakeWorker;
 try {
  FakeWorker.workers = [];
  const host = new Element('section');
  const audio = {calibration: {pitchCents: -10}};
  const applied = [], heard = [];
  let stopped = 0;
  const ui = mountFitUI(host, {
   getDesign: () => design, getAudio: () => audio,
   getMeasurements: () => [61, null, 71], getRecording: () => ({frequencies: [60, 65, 70], spectra}),
   applyCalibration: value => applied.push(value),
   audition: value => heard.push(value), stop: () => stopped++
  });
  const controls = host.children[0];
  const calculate = find(controls, 'Fit profile');
  const before = find(controls, '▶ Before · all notes');
  const after = find(controls, '▶ After · all notes');
  const accept = find(controls, 'Apply profile');
  calculate.onclick();
  const first = FakeWorker.workers.at(-1);
  assert.deepEqual(first.request.measuredHz, [60, 65, 70]);
  assert.deepEqual(first.request.spectra, spectra);
  assert.equal(first.request.keepPitch, true);
  assert.equal(accept.disabled, true);
  ui.setSource(false);
  assert.equal(first.terminated, true);
  first.reply(result);
  assert.equal(accept.disabled, true);
  calculate.onclick();
  const second = FakeWorker.workers.at(-1);
  assert.deepEqual(second.request.measuredHz, [61, null, 71]);
  assert.equal(second.request.spectra, null);
  assert.equal(second.request.keepPitch, false);
  ui.setSource(true);
  assert.equal(second.terminated, true);
  second.reply(result);
  assert.equal(accept.disabled, true);
  const pitchOption = controls.children[0].children[0];
  pitchOption.checked = true;
  pitchOption.onchange();
  calculate.onclick();
  const third = FakeWorker.workers.at(-1);
  assert.deepEqual(third.request.measuredHz, [60, 65, 70]);
  assert.equal(third.request.keepPitch, false);
  third.reply(result);
  assert.equal(third.terminated, true);
  assert.equal(accept.disabled, false);
  assert.equal(applied.length, 0);
  before.onclick(); after.onclick();
  assert.equal(heard[0].pitchCents, -10);
  assert.deepEqual(heard[1], result.calibration);
  accept.onclick();
  assert.deepEqual(applied, [result.calibration]);
  assert.equal(accept.disabled, true);
  assert.match(host.children[1].textContent, /calibration panel/);
  assert.ok(stopped >= 2);
 } finally {
  globalThis.document = oldDocument; globalThis.Worker = oldWorker;
 }
});

test('fit UI reports missing or invalid measurements without starting a worker', () => {
 const oldDocument = globalThis.document, oldWorker = globalThis.Worker;
 globalThis.document = {createElement: tag => new Element(tag)};
 globalThis.Worker = FakeWorker;
 try {
  FakeWorker.workers = [];
  const host = new Element('section');
  let measurements = null;
  let recording = null;
  const ui = mountFitUI(host, {
   getDesign: () => design, getAudio: () => ({}),
   getMeasurements: () => measurements, getRecording: () => recording,
   applyCalibration() {}, audition() {}, stop() {}
  });
  const calculate = find(host.children[0], 'Fit profile');
  calculate.onclick();
  assert.equal(FakeWorker.workers.length, 0);
  assert.equal(host.children[1].dataset.error, 'true');
  assert.match(host.children[1].textContent, /Analyze the recording/);
  recording = {frequencies: [60, 65, 70], spectra: [spectra[0], null, null]};
  calculate.onclick();
  assert.equal(FakeWorker.workers.length, 0);
  assert.match(host.children[1].textContent, /detected harmonics/);
  ui.setSource(false);
  measurements = [60, -1, 70];
  calculate.onclick();
  assert.equal(FakeWorker.workers.length, 0);
  assert.match(host.children[1].textContent, /At least two measurements/);
 } finally {
  globalThis.document = oldDocument; globalThis.Worker = oldWorker;
 }
});
