import {modeWeights} from './physics.js';

// Modal oscillator bank with physically estimated damping. Sustained mode
// approximates a continuously driven resonance; impulse mode rings down.
export function synthesize(
 modes,
 {
  duration = 1.6,
  brightness = 0.55,
  breath = 0.12,
  volume = 0.25,
  sampleRate = 44100,
  modalData = null,
  excitation = 'sustain',
  seed: initialSeed = 12345678
 } = {}
) {
 const N = Math.floor(duration * sampleRate);
 const data = new Float32Array(N);
 let seed = initialSeed;
 let low = 0;

 const indices = modes.map((f, i) => (f < sampleRate * 0.43 ? i : -1)).filter(i => i >= 0);
 const frequencies = indices.map(i => modes[i]);
 const properties = modalData ? indices.map(i => modalData[i]) : null;
 const weights = modeWeights(frequencies, brightness, properties);
 const sum = weights.reduce((a, b) => a + b, 0) || 1;
 const release = Math.min(0.35, duration * 0.3);
 const stop = duration - release;
 const impulse = excitation === 'impulse';

 for (let i = 0; i < N; i++) {
  const t = i / sampleRate;
  const attack = Math.min(1, t / 0.008);
  const tail = Math.min(1, (duration - t) / 0.025);
  const vibrato = impulse ? 0 : 0.003 / (2 * Math.PI * 5) * (1 - Math.cos(2 * Math.PI * 5 * t));
  let y = 0;

  for (let j = 0; j < frequencies.length; j++) {
   const rate = properties?.[j]?.decay ?? (8 + j * 4);
   const env = impulse
    ? Math.exp(-rate * t)
    : (1 - Math.exp(-rate * Math.min(t, stop))) * Math.exp(-rate * Math.max(0, t - stop));
   const gain = impulse ? 1 : (properties?.[j]?.driveGain ?? 1);
   y += weights[j] * env * gain * Math.sin(2 * Math.PI * frequencies[j] * (t + vibrato) + j * 0.17);
  }

  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  low = 0.89 * low + 0.11 * (seed / 2147483648 - 1);
  const noiseEnvelope = impulse
   ? Math.exp(-20 * t)
   : Math.min(1, t / 0.045) * Math.min(1, (duration - t) / 0.16);
  data[i] = volume * attack * tail * (y / sum + breath * noiseEnvelope * low) * 0.85;
 }
 return data;
}

export function wav(data, sampleRate = 44100) {
 const b = new ArrayBuffer(44 + data.length * 2);
 const v = new DataView(b);
 const writeAscii = (offset, text) => {
  [...text].forEach((c, j) => v.setUint8(offset + j, c.charCodeAt(0)));
 };
 writeAscii(0, 'RIFF');
 v.setUint32(4, b.byteLength - 8, true);
 writeAscii(8, 'WAVE');
 writeAscii(12, 'fmt ');
 v.setUint32(16, 16, true);
 v.setUint16(20, 1, true);
 v.setUint16(22, 1, true);
 v.setUint32(24, sampleRate, true);
 v.setUint32(28, sampleRate * 2, true);
 v.setUint16(32, 2, true);
 v.setUint16(34, 16, true);
 writeAscii(36, 'data');
 v.setUint32(40, data.length * 2, true);
 for (let i = 0; i < data.length; i++) {
  v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, data[i])) * 32767), true);
 }
 return b;
}

// A single source owns the entire playback session. A generation token also
// invalidates pending AudioContext.resume() calls after stop/replacement.
export class Player {
 constructor({
  createContext = () => new AudioContext(),
  setInterval: repeat = (fn, ms) => globalThis.setInterval(fn, ms),
  clearInterval: clear = id => globalThis.clearInterval(id)
 } = {}) {
  this.createContext = createContext;
  this.repeat = repeat;
  this.clear = clear;
  this.token = 0;
  this.source = null;
  this.interval = null;
  this.session = null;
 }

 get elapsed() {
  return this.source ? Math.max(0, this.context.currentTime - this.startedAt) : null;
 }

 async play(data, sampleRate = 44100, {prepare, cues = [], onCue = () => {}, onState = () => {}} = {}) {
  this.stop();
  const token = this.token;
  this.session = {onState, onCue};
  onState(true);
  try {
   const context = this.context ??= this.createContext();
   await context.resume();
   if (token === this.token && prepare) await prepare();
   if (token !== this.token) return;
   const buffer = context.createBuffer(1, data.length, sampleRate);
   buffer.copyToChannel(data, 0);
   const source = context.createBufferSource();
   source.buffer = buffer;
   source.connect(context.destination);
   this.source = source;
   const start = this.startedAt = context.currentTime;
   let previous = -2;
   const tick = () => {
    if (token !== this.token) return;
    const t = context.currentTime - start;
    const index = cues.findIndex(c => t >= c.start && t < c.end);
    if (index !== previous) {
     previous = index;
     onCue(index < 0 ? null : cues[index], index);
    }
   };
   source.onended = () => {
    if (token === this.token) this.stop();
   };
   source.start(start);
   tick();
   if (cues.length) this.interval = this.repeat(tick, 20);
  } catch (e) {
   if (token !== this.token) return;
   this.stop();
   throw e;
  }
 }

 stop() {
  this.token++;
  if (this.interval !== null) {
   this.clear(this.interval);
   this.interval = null;
  }
  const source = this.source;
  this.source = null;
  if (source) {
   source.onended = null;
   try { source.stop(); } catch {}
   try { source.disconnect(); } catch {}
  }
  const session = this.session;
  this.session = null;
  if (session) {
   session.onCue(null, -1);
   session.onState(false);
  }
 }
}

// Independent resonator voices. The level control is a relative mix, not SPL.
export function mixVoices(melody, drone, settings = {}) {
 const main = synthesize(melody, settings);
 if (!drone?.length || !(settings.droneLevel > 0)) return main;
 const other = synthesize(drone, {
  ...settings,
  modalData: settings.droneModalData ?? null,
  seed: 324987123
 });
 const level = Math.max(0, Math.min(1, settings.droneLevel));
 for (let i = 0; i < main.length; i++) {
  main[i] = (main[i] + other[i] * level) / (1 + level);
 }
 return main;
}
