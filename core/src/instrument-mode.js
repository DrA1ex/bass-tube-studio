import {defaults, normalize} from './design.js';

const layoutKeys = ['count', 'countFromFold', 'placementResolved', 'resolvedCount', 'foldOffsets'];
const melodyKeys = ['mode', 'holeCount', 'scale', 'customSteps', 'holeOverrides', 'droneNote', ...layoutKeys];
const sliderKeys = ['sliderSteps', ...layoutKeys];
const pick = (source, keys) => Object.fromEntries(keys.map(key => [key, source[key]]));

export const chosenStraightCount = params => params.countFromFold === true ? 0 : params.count;

export function releaseResolvedLayout(params) {
 return {
  ...params,
  count: chosenStraightCount(params),
  countFromFold: false,
  placementResolved: false,
  resolvedCount: 0,
  foldOffsets: [],
  holeOverrides: params.placementResolved ? [] : params.holeOverrides ?? []
 };
}

function saveVariant(params, keys) {
 return {...pick(params, keys), layoutNote: params.note};
}

function restoreVariant(variant, note) {
 if (!variant) return;
 const {layoutNote, ...fields} = variant;
 return layoutNote && layoutNote !== note && fields.mode !== 'length'
  ? releaseResolvedLayout(fields)
  : fields;
}

export function instrumentMode(params) {
 return params.sliderSteps ? 'slider' : params.droneNote ? 'drone' : 'melody';
}

export function setInstrumentMode(params, mode, derivedNote) {
 const resume = {...params.instrumentResume};
 const previous = instrumentMode(params);
 if (previous === mode) return params;

 if (mode === 'slider') {
  resume.melody = saveVariant(params, melodyKeys);
  const note = params.mode === 'length' ? derivedNote || params.note : params.note;
  return {
   ...params,
   ...pick(defaults, melodyKeys),
   ...restoreVariant(resume.slider, note),
   mode: 'note',
   note,
   sliderSteps: resume.slider?.sliderSteps || 1,
   instrumentResume: resume
  };
 }

 if (previous === 'slider') {
  resume.slider = saveVariant(params, sliderKeys);
  params = {...params, ...pick(defaults, layoutKeys), ...restoreVariant(resume.melody, params.note), sliderSteps: 0};
 }
 if (mode === 'drone') {
  params = {...params, droneNote: params.droneNote || resume.droneNote || 'G2'};
 } else if (params.droneNote) {
  resume.droneNote = params.droneNote;
  params = {...params, droneNote: ''};
 }
 return {...params, instrumentResume: resume};
}

export function readInstrumentResume(params, raw) {
 if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
 const resume = {};
 const base = {...params, source: 'membrane', termination: 'open'};
 function readVariant(key, keys, patch) {
  const variant = raw[key];
  if (!variant || typeof variant !== 'object' || Array.isArray(variant)) return;
  const fields = pick({...defaults, ...variant}, keys);
  try {
   normalize({...base, ...patch, ...fields});
   resume[key] = structuredClone({...fields, ...(typeof variant.layoutNote === 'string' ? {layoutNote: variant.layoutNote} : {})});
  } catch {}
 }
 readVariant('melody', melodyKeys, {sliderSteps: 0});
 readVariant('slider', sliderKeys, {mode: 'note', holeCount: 0, scale: 'major', holeOverrides: [], droneNote: ''});
 if (typeof raw.droneNote === 'string') {
  try {
   normalize({...base, sliderSteps: 0, droneNote: raw.droneNote});
   resume.droneNote = raw.droneNote;
  } catch {}
 }
 return Object.keys(resume).length ? resume : undefined;
}
