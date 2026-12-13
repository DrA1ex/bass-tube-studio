import {CoreError} from './messages.js';
import {defaults, normalize, stoppedWhistleLayoutKey} from './design.js';
import {whistleEnabled, whistleResumeKeys} from './whistle.js';
import {startingCalibration} from './reference-profile.js';
import {readPhysicalCalibration} from './physical-calibration.js';
import {readAcousticReturns} from './acoustic-returns.js';
import {readInstrumentResume} from './instrument-mode.js';

export const audioDefaults = Object.freeze({
 duration: 1.6,
 bpm: 90,
 brightness: 0.55,
 breath: 0.12,
 volume: 0.25,
 droneLevel: 0.35,
 lossScale: 1,
 excitation: 'sustain',
 model: 'physical',
 calibration: startingCalibration
});

export const audioRanges = Object.freeze({
 duration: [0.3, 5],
 brightness: [0, 1],
 breath: [0, 1],
 volume: [0, 0.7],
 droneLevel: [0, 1],
 lossScale: [0.25, 4]
});

export function readParams(raw) {
 if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
  throw new CoreError('project.invalidParameters');
 }
 const p = {
  ...defaults,
  layout: 'square',
  autoFitFolds: !(Array.isArray(raw.holeOverrides) && raw.holeOverrides.some(o => o?.column && o.z !== undefined))
 };
 for (const k of Object.keys(defaults)) {
  if (Object.hasOwn(raw, k)) p[k] = structuredClone(raw[k]);
 }
 const acousticReturns = readAcousticReturns(raw.acousticReturns);
 if (acousticReturns) p.acousticReturns = acousticReturns;
 normalize(p);
 if (!Object.hasOwn(raw, 'legacyStoppedWhistleLayout')) p.legacyStoppedWhistleLayout = stoppedWhistleLayoutKey(p);
 const instrumentResume = readInstrumentResume(p, raw.instrumentResume);
 if (instrumentResume) p.instrumentResume = instrumentResume;
 if (whistleEnabled(p) && raw.whistleResume && typeof raw.whistleResume === 'object' && !Array.isArray(raw.whistleResume)) {
  // Projects saved before whistle fingering stored the membrane scale here.
  // Keep it for a return to the membrane when the whistle has no active scale.
  const legacyKeys = p.holeCount ? [] : ['holeCount', 'scale', 'customSteps', 'holeOverrides'];
  const values = whistleResumeKeys.map(k => [k, Object.hasOwn(raw.whistleResume, k) ? structuredClone(raw.whistleResume[k]) : defaults[k]]);
  for (const k of legacyKeys) if (Object.hasOwn(raw.whistleResume, k)) values.push([k, structuredClone(raw.whistleResume[k])]);
  const resume = Object.fromEntries(values);
  if (p.holeCount) delete resume.sliderSteps;
  normalize({...p, ...resume, source: 'membrane', termination: 'open'});
  p.whistleResume = resume;
 }
 return p;
}

export function readAudio(raw) {
 const a = {...audioDefaults};
 for (const [k, [min, max]] of Object.entries(audioRanges)) {
  const v = raw?.[k];
  if (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max) {
   a[k] = v;
  }
 }
 if ([60, 90, 120, 150].includes(raw?.bpm)) a.bpm = raw.bpm;
 if (['sustain', 'impulse'].includes(raw?.excitation)) a.excitation = raw.excitation;
 if (['simple', 'physical'].includes(raw?.model)) a.model = raw.model;
 const calibration = readPhysicalCalibration(raw?.calibration ?? startingCalibration);
 const profileLoss = raw?.calibration?.lossScale;
 if (typeof profileLoss !== 'number' || !Number.isFinite(profileLoss) || profileLoss < 0.25 || profileLoss > 4) {
  calibration.lossScale = a.lossScale;
 }
 a.lossScale = calibration.lossScale;
 a.calibration = calibration;
 return a;
}

export function readProject(raw, {legacy = false} = {}) {
 if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
  throw new CoreError('project.invalidFormat');
 }
 if (legacy && !Object.hasOwn(raw, 'version')) {
  return {params: readParams(raw), audio: readAudio()};
 }
 if (raw.version !== 1) throw new CoreError('project.unknownVersion');
 return {params: readParams(raw.params), audio: readAudio(raw.audio)};
}

export function projectJSON(params, audio) {
 return JSON.stringify({version: 1, params: {...params, legacyStoppedWhistleLayout: params.legacyStoppedWhistleLayout ?? ''}, audio: readAudio(audio)}, null, 2);
}

// Do not allow the UI to offer a resolution the mesh engine will reject.
export function allowedQuality(wall, options) {
 return options.filter(h => Number.isFinite(h) && h >= 0.1 && h <= 2 && h <= wall / 1.1 + 1e-10);
}
