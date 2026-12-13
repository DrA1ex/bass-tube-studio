import {whistleJetSpeed} from './whistle.js';

const TAU = 2 * Math.PI;
const CYCLE_SIZE = 256;
const MAX_HARMONICS = 12;

function jetDrive(p, f0, brightness) {
 const h = p.whistle;
 const speed = whistleJetSpeed(h, p.whistlePressure);
 const theta = speed * 1000 / (f0 * h.window);
 const delay = h.window / (0.4 * speed * 1000);
 const coupling = 0.12 + 0.88 * Math.exp(-1.5 * Math.log(theta / 11) ** 2);
 // A Bickley jet split by the labium gives a tanh flow division. Approximate
 // the finite edge by broadening that division over the edge thickness.
 // The axial flue occupies the inner side of the bore wall.
 const offset = h.axial ? h.edgeCenter - (h.bore - h.flue / 2)
  : h.edgeCenter - (h.chamber + h.flue / 2);
 const shear = Math.hypot(0.4 * h.flue, h.edge / Math.sqrt(12));
 const swing = h.flue * (0.45 + 0.9 * coupling) * (0.55 + 0.75 * brightness);
 const flux = Float64Array.from({length: CYCLE_SIZE}, (_, i) =>
  Math.tanh((swing * Math.sin(TAU * (i / CYCLE_SIZE - f0 * delay)) - offset) / shear));
 // Relative pressure scale for dQ/dt. Saturation of the displacement is
 // prescribed, since jet receptivity and nonlinear losses need measurements.
 const drive = 1.6 * coupling * speed / 14.6 * h.flue * Math.sqrt(h.width * h.flue / h.window) * f0 / 150;
 return {flux, drive, speed, delay, coupling};
}

function cycleAt(coefficients, phase) {
 let sum = 0;
 for (let i = 0; i < coefficients.length; i++) {
  const [re, im] = coefficients[i];
  const angle = TAU * phase * (i + 1);
  sum += re * Math.cos(angle) - im * Math.sin(angle);
 }
 return sum;
}

function multiply([ar, ai], [br, bi]) {
 return [ar * br - ai * bi, ar * bi + ai * br];
}

// A prescribed periodic jet at the labium, with its Fourier components passed
// through either the lossy bore transfer or the simple resonance approximation.
// The playing register follows the given f0 in both cases.
export function synthesizeWhistle(d, f0, q, transfer, {
 duration = 1.6,
 brightness = 0.55,
 breath = 0.12,
 volume = 0.25,
 sampleRate = 44100,
 seed = 12345678,
 onTrace
} = {}) {
 const h = d.p.whistle;
 const {flux, drive, speed, delay, coupling} = jetDrive(d.p, f0, brightness);
 const acoustic = [], pressure = [];
 for (let n = 1; n <= MAX_HARMONICS && n * f0 < 0.43 * sampleRate; n++) {
  let re = 0, im = 0;
  for (let i = 0; i < CYCLE_SIZE; i++) {
   const angle = TAU * i * n / CYCLE_SIZE;
   re += flux[i] * Math.cos(angle);
   im -= flux[i] * Math.sin(angle);
  }
  // The derivative of the split flow produces a dipole pressure drive.
  // Spread the travel time over the jet shear layer. This damps short
  // waves at low speeds instead of exciting every nearby bore peak equally.
  const spread = TAU * n * f0 * 0.22 * delay;
  const gain = 2 * n * drive * Math.exp(-0.5 * spread ** 2) / CYCLE_SIZE;
  const source = [-im * gain, re * gain];
  const response = transfer(n * f0);
  acoustic.push(multiply(source, response.radiation));
  if (onTrace) pressure.push(multiply(source, response.pressure));
 }
 const audible = Float32Array.from({length: CYCLE_SIZE + 1}, (_, i) => cycleAt(acoustic, i / CYCLE_SIZE));
 const peak = audible.reduce((value, sample) => Math.max(value, Math.abs(sample)), 0);
 // Compress the listening level smoothly with a common reference across
 // configurations, so louder heads remain louder without clipping samples.
 const toneGain = volume / Math.hypot(1, peak);
 const length = Math.max(1, Math.floor(duration * sampleRate));
 const out = new Float32Array(length);
 const phase = onTrace ? new Float32Array(length) : null;
 const envelope = onTrace ? new Float32Array(length) : null;
 const settle = Math.min(0.17, q / (Math.PI * f0));
 const attack = Math.min(duration * 0.4, 0.014 + 1.5 * delay + settle * (1.45 - coupling));
 const release = Math.min(duration * 0.3, 0.025 + settle * 0.9);
 const airHz = Math.min(sampleRate * 0.35, speed * 120 / h.flue);
 const airHigh = Math.exp(-TAU * airHz / sampleRate);
 const airLow = Math.exp(-TAU * airHz * 0.24 / sampleRate);
 const noiseGain = volume * breath * Math.min(.38, .11 * (speed / 14.6) * Math.sqrt(h.width * h.flue / 12))
  * (1.4 - 0.65 * coupling);
 let low = 0, high = 0;
 for (let i = 0; i < length; i++) {
  const t = i / sampleRate, cycles = t * f0;
  const ramp = Math.min(1, t / attack, (length - 1 - i) / (release * sampleRate));
  const env = ramp * ramp * (3 - 2 * ramp);
  const position = (cycles - Math.floor(cycles)) * CYCLE_SIZE;
  const index = Math.floor(position);
  const tone = audible[index] + (audible[index + 1] - audible[index]) * (position - index);
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  const white = seed / 2147483648 - 1;
  high = airHigh * high + (1 - airHigh) * white;
  low = airLow * low + (1 - airLow) * white;
  const air = (high - low) * (1 + 1.2 * Math.exp(-t / 0.03));
  out[i] = env * (toneGain * tone + noiseGain * air);
  if (phase) {
   phase[i] = cycles;
   envelope[i] = env;
  }
 }
 if (onTrace) {
  const cycle = Float32Array.from({length: CYCLE_SIZE}, (_, i) => cycleAt(pressure, i / CYCLE_SIZE));
  onTrace({phase, envelope, dynamics: new Float32Array(length), softPressure: cycle, fullPressure: cycle});
 }
 return out;
}

export function synthesizeModalWhistle(d, properties, settings) {
 const f0 = properties[0].frequency;
 const transfer = f => {
  // Use the nearest estimated resonance as a local approximation to the
  // inlet admittance. A capped tube has no even modes until a side vent
  // changes its acoustic boundary conditions.
  const mode = properties.reduce((nearest, item) =>
   Math.abs(item.frequency - f) < Math.abs(nearest.frequency - f) ? item : nearest);
  const detune = mode.Q * (f / mode.frequency - mode.frequency / f);
  const scale = 0.008 * mode.Q * (f / f0) ** 0.35 / (1 + detune ** 2);
  return {radiation: [scale, -scale * detune]};
 };
 return synthesizeWhistle(d, f0, properties[0].Q, transfer, settings);
}
