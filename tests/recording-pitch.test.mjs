import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {analyzeRecording, splitRecordingNotes, harmonicLevels} from '../src/recording-pitch.js';
import {referenceHz} from '../src/reference-profile.js';

const rate = 16000;

function synthetic(notes, {noise = 0.002, gap = 0.22, weakFundamental = false} = {}) {
 let seed = 1234567;
 const rand = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2147483648 - 1;
 };
 const portions = [new Float32Array(Math.round(rate * 0.2))];
 for (const {frequency, duration = 0.55} of notes) {
  const data = new Float32Array(Math.round(duration * rate));
  for (let i = 0; i < data.length; i++) {
   const t = i / rate;
   const edge = Math.min(1, t / 0.02, (duration - t) / 0.025);
   const h1 = weakFundamental ? 0.06 : 0.8;
   data[i] = Math.max(0, edge) * 0.075 * (
    h1 * Math.sin(2 * Math.PI * frequency * t)
    + Math.sin(4 * Math.PI * frequency * t)
    + 0.55 * Math.sin(6 * Math.PI * frequency * t)
    + 0.25 * Math.sin(8 * Math.PI * frequency * t)
   ) + noise * rand();
  }
  portions.push(data, new Float32Array(Math.round(gap * rate)));
 }
 const length = portions.reduce((sum, p) => sum + p.length, 0);
 const out = new Float32Array(length);
 let offset = 0;
 for (const p of portions) { out.set(p, offset); offset += p.length; }
 return out;
}

test('pause splitting keeps repeated notes separate and harmonic evidence recovers weak fundamentals', () => {
 const signal = synthetic([
  {frequency: 60}, {frequency: 60}, {frequency: 90}
 ], {noise: 0.004, weakFundamental: true});
 const split = splitRecordingNotes(signal, rate);
 assert.equal(split.segments.length, 3);
 const result = analyzeRecording(signal, rate);
 assert.equal(result.notes.length, 3);
 for (const [i, expected] of [60, 60, 90].entries()) {
  assert.ok(Math.abs(result.notes[i].frequency / expected - 1) < 0.02,
   `Note ${i} should be ${expected} Hz, got ${result.notes[i].frequency}`);
 }
});

test('low C1 weak-fundamental note remains in range', () => {
 const signal = synthetic([{frequency: 32.7, duration: 0.7}], {weakFundamental: true, noise: 0.002});
 const result = analyzeRecording(signal, rate);
 assert.equal(result.notes.length, 1);
 assert.ok(Math.abs(result.notes[0].frequency - 32.7) < 0.3);
});

test('harmonic levels are relative to the strongest partial, bounded and Nyquist aware', () => {
 const frequency = 80;
 const samples = new Float32Array(rate);
 for (let i = 0; i < samples.length; i++) {
  const t = i / rate;
  samples[i] = 0.1 * Math.sin(2 * Math.PI * frequency * t)
   + Math.sin(4 * Math.PI * frequency * t)
   + 0.5 * Math.sin(6 * Math.PI * frequency * t)
   + 0.25 * Math.sin(8 * Math.PI * frequency * t);
 }
 const levels = harmonicLevels(samples, rate, frequency, 0.1, 0.9);
 assert.equal(levels.length, 48);
 assert.deepEqual(levels.slice(0, 4), [-20, 0, -6, -12]);
 assert.ok(levels.every(value => value === null || value >= -40 && value <= 0));

 const lowRate = new Float32Array(8000);
 for (let i = 0; i < lowRate.length; i++) lowRate[i] = Math.sin(2 * Math.PI * 180 * i / 8000);
 const high = harmonicLevels(lowRate, 8000, 180, 0.1, 0.9);
 assert.ok(high[21] !== null); // 22 * 180 < 4000 Hz
 assert.equal(high[22], null); // 23 * 180 > Nyquist
});

test('harmonic spectrum follows a note with slight frequency drift', () => {
 const samples = new Float32Array(rate);
 let phase = 0;
 for (let i = 0; i < samples.length; i++) {
  const t = i / rate;
  phase += 2 * Math.PI * (80 + 0.8 * (t - 0.5)) / rate;
  samples[i] = 0.15 * Math.sin(phase) + Math.sin(2 * phase) + 0.45 * Math.sin(3 * phase);
 }
 const levels = harmonicLevels(samples, rate, 80, 0.1, 0.9);
 assert.equal(levels[1], 0);
 assert.ok(levels[0] < -13 && levels[0] > -20);
 assert.ok(levels[2] < -4 && levels[2] > -10);
});

test('silence and partial recordings cannot silently fabricate the required note count', () => {
 let seed = 12;
 const noise = new Float32Array(rate);
 for (let i = 0; i < noise.length; i++) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  noise[i] = (seed / 2147483648 - 1) * 0.004;
 }
 assert.equal(analyzeRecording(noise, rate).notes.length, 0);
 const partial = synthetic([{frequency: 65, duration: 0.5}, {frequency: 73, duration: 0.08}], {noise: 0.001});
 assert.equal(analyzeRecording(partial, rate).notes.length, 1);
});

const recording = new URL('../out/acoustic-check/record.wav', import.meta.url);
test('supplied six-note recording matches measured reference fundamentals', {skip: !existsSync(recording)}, () => {
 const wav = readFileSync(recording);
 assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
 assert.equal(wav.readUInt16LE(20), 1); // PCM
 assert.equal(wav.readUInt16LE(22), 1); // mono
 assert.equal(wav.readUInt16LE(34), 16);
 const sampleRate = wav.readUInt32LE(24);
 const samples = new Float32Array((wav.length - 44) / 2);
 for (let i = 0; i < samples.length; i++) samples[i] = wav.readInt16LE(44 + 2 * i) / 32768;
 const result = analyzeRecording(samples, sampleRate);
 assert.equal(result.notes.length, referenceHz.length);
 result.notes.forEach((note, i) => {
  assert.ok(Math.abs(note.frequency - referenceHz[i]) < 0.25,
   `Recorded note ${i}: ${note.frequency} Hz vs ${referenceHz[i]} Hz`);
  assert.equal(note.spectrum.length, 48);
  assert.ok(note.spectrum.some(level => level === 0));
  assert.ok(note.spectrum.every(level => level === null || level >= -40 && level <= 0));
 });
});
