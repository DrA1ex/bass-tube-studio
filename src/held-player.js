import {t} from './i18n.js';
import {noteSound, SAMPLE_RATE} from './playback.js';

const FADE = 0.035;
const RELEASE = 0.025;

function crossingNear(phase, target, radius) {
 let best = -1, distance = Infinity;
 const lo = Math.max(1, target - radius), hi = Math.min(phase.length - 1, target + radius);
 for (let i = lo; i <= hi; i++) {
  if (Math.floor(phase[i - 1]) === Math.floor(phase[i])) continue;
  const delta = Math.abs(i - target);
  if (delta < distance) { best = i; distance = delta; }
 }
 return best;
}

// The first pass includes the attack. Subsequent passes repeat only a steady
// phase-aligned region. Its last samples converge on the preceding head samples
// so the loop junction has matching value and slope even with breath noise.
export function prepareHeldLoop(samples, sampleRate, phase = null) {
 if (!samples?.length || !Number.isFinite(sampleRate) || sampleRate <= 0) {
  throw Error(t('Invalid sustained-note data.'));
 }
 const length = samples.length;
 const margin = Math.round(sampleRate * .12);
 const startTarget = Math.round(sampleRate * .42);
 const endTarget = Math.min(length - margin, Math.round(sampleRate * 1.5));
 let start = Math.min(startTarget, Math.floor(length * .3));
 let end = Math.min(endTarget, length - margin);
 if (phase?.length === length) {
  const radius = Math.round(sampleRate * .055);
  const a = crossingNear(phase, start, radius);
  const b = crossingNear(phase, end, radius);
  if (a > 0 && b > a + sampleRate * .22) { start = a; end = b; }
 }
 if (end - start < sampleRate * .12 || start < sampleRate * .04) {
  throw Error(t('The signal is too short to sustain.'));
 }
 const data = Float32Array.from(samples);
 const overlap = Math.min(Math.round(sampleRate * .012), Math.floor(start / 3), Math.floor((end - start) / 4));
 for (let j = 0; j < overlap; j++) {
  const u = (j + 1) / overlap;
  const w = u * u * (3 - 2 * u);
  const i = end - overlap + j;
  data[i] = data[i] * (1 - w) + data[start - overlap + j] * w;
 }
 return {data, loopStart: start / sampleRate, loopEnd: end / sampleRate};
}

export function createHeldPlayer(player, {onState = () => {}, onTrace = () => {}, onError = () => {}} = {}) {
 let generation = 0;
 let voice = null;
 let held = false;
 const position = (item, seconds) => {
  const t = Math.max(0, seconds);
  return t < item.loopEnd ? t : item.loopStart + (t - item.loopEnd) % (item.loopEnd - item.loopStart);
 };

 function retire(item, seconds = RELEASE) {
  if (!item) return;
  const t = item.context.currentTime;
  const gain = item.gain.gain;
  if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(t);
  else {
   gain.cancelScheduledValues(t);
   gain.setValueAtTime(Math.min(1, Math.max(0, (t - item.startedAt) / FADE)), t);
  }
  gain.linearRampToValueAtTime(0, t + seconds);
  try { item.source.stop(t + seconds + .005); } catch {}
  item.source.onended = () => {
   try { item.source.disconnect(); } catch {}
   try { item.gain.disconnect(); } catch {}
  };
 }

 async function switchTo(d, n, audio) {
  const token = ++generation;
  try {
   const context = player.context ??= player.createContext();
   const sampleRate = context.sampleRate || SAMPLE_RATE;
   const traces = [];
   const settings = {
    ...audio, sampleRate, duration: Math.max(2, audio?.duration || 0),
    excitation: 'sustain', onField: trace => traces.push(trace)
   };
   const samples = noteSound(d, n, settings);
   const loop = prepareHeldLoop(samples, sampleRate, traces[0]?.phase);
   await context.resume();
   if (token !== generation) return;
   const buffer = context.createBuffer(1, loop.data.length, sampleRate);
   buffer.copyToChannel(loop.data, 0);
   const source = context.createBufferSource();
   const gain = context.createGain();
   source.buffer = buffer;
   source.loop = true;
   source.loopStart = loop.loopStart;
   source.loopEnd = loop.loopEnd;
   source.connect(gain);
   gain.connect(context.destination);
   const now = context.currentTime;
   gain.gain.setValueAtTime(0, now);
   gain.gain.linearRampToValueAtTime(1, now + FADE);
   const previous = voice;
   let offset = previous ? loop.loopStart : 0;
   if (previous?.phase?.length && traces[0]?.phase?.length) {
    const oldIndex = Math.min(previous.phase.length - 1,
     Math.floor(position(previous, previous.offset + now - previous.startedAt) * sampleRate));
    const oldPhase = previous.phase[oldIndex] % 1;
    const nextPhase = traces[0].phase;
    const from = Math.round(loop.loopStart * sampleRate);
    const to = Math.min(nextPhase.length - 1, from + Math.round(sampleRate / Math.max(1, n.frequency || traces[0].f0 || 100)) + 2);
    let best = from, error = Infinity;
    for (let i = from; i <= to; i++) {
     const p = nextPhase[i] % 1;
     const delta = Math.min(Math.abs(p - oldPhase), 1 - Math.abs(p - oldPhase));
     if (delta < error) { error = delta; best = i; }
    }
    offset = best / sampleRate;
   }
   const next = {source, gain, context, startedAt: now, offset, phase: traces[0]?.phase,
    loopStart: loop.loopStart, loopEnd: loop.loopEnd};
   voice = next;
   source.start(now, offset);
   retire(previous, FADE);
   onTrace(traces);
   if (!held) { held = true; onState(true); }
  } catch (error) {
   if (token === generation) onError(error);
  }
 }

 return {
  start(d, n, audio) {
   player.stop();
   return switchTo(d, n, audio);
  },
  update(d, n, audio) { return switchTo(d, n, audio); },
  stop() {
   generation++;
   retire(voice);
   voice = null;
   if (held) { held = false; onState(false); }
  },
  get active() { return held; },
  get elapsed() {
   if (!voice) return null;
   return position(voice, voice.offset + voice.context.currentTime - voice.startedAt);
  },
  get unwrappedElapsed() {
   return voice ? Math.max(0, voice.offset + voice.context.currentTime - voice.startedAt) : null;
  },
  wrap(seconds) {
   if (!voice) return null;
   return position(voice, Number(seconds) || 0);
  }
 };
}
