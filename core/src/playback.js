import {CoreError} from './messages.js';
// Build the actual playable notes from the calculated acoustic model, not MIDI targets.
import {noteName} from './design.js';
import {sliderModes} from './slider.js';
import {modalProperties} from './physics.js';
import {mixVoices} from './audio.js';
import {mixPhysicalVoices} from './physical-audio.js';
import {synthesizeModalWhistle} from './whistle-audio.js';

export const SAMPLE_RATE = 44100;

export function playableNotes(d) {
 if (d.slider) {
  return d.slider.stops.map((s, i) => {
   const modes = sliderModes(d, s.travel);
   const f = modes[0];
   return {
    id: i,
    note: s.note,
    frequency: f,
    target: s.frequency,
    cents: 1200 * Math.log2(f / s.frequency),
    travel: s.travel,
    modes
   };
  });
 }
 if (d.fingerings?.length) {
  return d.fingerings.map(f => ({...f, id: f.open, fingering: f.open}));
 }
 return [{
  id: 0,
  note: d.note,
  frequency: d.frequency,
  cents: d.cents,
  target: d.frequency / 2 ** (d.cents / 1200),
  modes: d.modes,
  fingering: 0
 }];
}

export function sliderNote(d, travel) {
 const modes = sliderModes(d, travel);
 const f = modes[0];
 const n = noteName(f, d.p.a4);
 return {id: null, note: n.note, frequency: f, cents: n.cents, travel, modes};
}

export function noteSound(d, n, settings = {}) {
 const fingering = n.fingering ?? 0;
 const travel = n.travel ?? 0;
 if (settings.model === 'physical') {
  return mixPhysicalVoices(d, n.modes, d.drone?.modes, {
   ...settings,
   fingering,
   travel
  });
 }
 const modalData = modalProperties(d, n.modes, {fingering, travel, lossScale: settings.lossScale});
 if (d.p.whistle && settings.excitation !== 'impulse') {
  return synthesizeModalWhistle(d, modalData, settings);
 }
 return mixVoices(n.modes, d.drone?.modes, {
  ...settings,
  modalData,
  droneModalData: d.drone
   ? modalProperties(d, d.drone.modes, {drone: true, lossScale: settings.lossScale})
   : null
 });
}

// One PCM buffer gives sample-accurate gaps, and one stop cancels every future note.
export function makeSequence(d, notes, settings, {sequence = false, bpm = 90, sampleRate = SAMPLE_RATE} = {}) {
 if (!notes.length) throw new CoreError('audio.emptySequence');
 if (!Number.isFinite(bpm) || bpm <= 0 || !Number.isInteger(sampleRate) || sampleRate <= 0) {
  throw new CoreError('audio.invalidPlayback');
 }
 const beat = 60 / bpm;
 const duration = sequence ? beat * 0.86 : settings.duration;
 const clips = notes.map(n => noteSound(d, n, {...settings, duration, sampleRate}));
 let cursor = 0;
 const starts = clips.map((clip, i) => {
  const start = sequence ? Math.round(i * beat * sampleRate) : cursor;
  cursor = start + clip.length;
  return start;
 });
 const length = starts.at(-1) + clips.at(-1).length;
 const data = new Float32Array(length);
 const cues = [];
 clips.forEach((clip, i) => {
  const offset = starts[i];
  cues.push({id: notes[i].id, start: offset / sampleRate, end: (offset + clip.length) / sampleRate});
  data.set(clip, offset);
 });
 return {data, cues, sampleRate};
}
