import {t} from './i18n.js';
import {defaults, design as buildDesign} from './design.js';
import {analyzePhysicalImpedance, buildAcousticSections} from './physical-audio.js';
import {validatePhysicalCalibration} from './physical-calibration.js';
import {readAudio, readProject} from './project.js';
import {sliderModes} from './slider.js';

const format = 'bass-tube-print-check';
const sources = ['physical-model', 'tuning-proposal', 'measurement-assisted-tuning'];
const positive = value => Number.isFinite(value) && value > 0;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function immutable(value) {
 if (!value || typeof value !== 'object') return value;
 for (const child of Object.values(value)) immutable(child);
 return Object.freeze(value);
}

function conditionsText(value) {
 if (typeof value !== 'string') throw Error(t("Enter the measurement conditions as text."));
 return value.trim();
}

function captureDate(value) {
 if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw Error(t("Invalid prediction date."));
 return new Date(value).toISOString();
}

function snapshotGeometry(d) {
 return structuredClone({
  lengthMm: d.L,
  columnCount: d.n,
  columns: d.cols,
  segments: d.segments,
  holes: d.holes.map(({column, z, angle, diameter, s}) => ({column, z, angle, diameter, s})),
  slider: d.slider ?? null,
  drone: d.drone ?? null
 });
}

function resolvedParams(d) {
 const params = Object.fromEntries(Object.keys(defaults).map(key => [key, structuredClone(d.p[key])]));
 params.placementResolved = true;
 params.resolvedCount = d.n;
 params.foldOffsets = d.p.symmetric ? [] : [...d.foldOffsets];
 params.autoFitFolds = false;
 params.holeOverrides = d.holes.map(({column, z, angle, diameter}) => ({column, z, angle, diameter}));
 if (d.p.acousticReturns) params.acousticReturns = structuredClone(d.p.acousticReturns);
 return params;
}

function validateTravel(travel, slider) {
 if (!Number.isFinite(travel) || travel < 0 || travel > (slider?.travel ?? 0)) {
  throw Error(t("The slider position is outside its calculated travel."));
 }
 return travel;
}

export function freezePrintForecast({design, audio, conditions = '', travel = 0, createdAt = new Date().toISOString()}) {
 if (!design?.p || !Array.isArray(design.holes) || !Array.isArray(design.fingerings)) {
  throw Error(t("Wait for the model to finish building."));
 }
 const project = {version: 1, params: resolvedParams(design), audio: readAudio(audio)};
 validateTravel(travel, design.slider);
 const sliderPitch = design.slider ? sliderModes(design, travel, 1)[0] : null;
 const fingerings = design.holes.length ? design.fingerings : [{
  target: sliderPitch ?? design.frequency,
  modes: [sliderPitch ?? design.modes[0]]
 }];
 let bendSource = null;
 const rows = fingerings.map(({target, modes}, open) => {
  const analysis = analyzePhysicalImpedance(design, [modes[0]], {
   fingering: open, travel, points: 2,
   calibration: project.audio.calibration, lossScale: project.audio.lossScale
  });
  bendSource = analysis.model.bend3dSource;
  return {open, predictedHz: analysis.soundingFrequency, targetHz: target};
 });
 return readForecast({
  source: 'physical-model', createdAt, conditions, travel, bendSource,
  geometry: snapshotGeometry(design), project, rows
 });
}

function readRows(rows, count) {
 if (!Array.isArray(rows) || rows.length !== count) throw Error(t("The prediction must cover every fingering in the project."));
 return Array.from(rows, (row, open) => {
  if (row?.open !== open || !positive(row.predictedHz) || !positive(row.targetHz)) {
   throw Error(t("Invalid prediction for fingering {fingering}.", {fingering: open}));
  }
  return {open, predictedHz: row.predictedHz, targetHz: row.targetHz};
 });
}

function validGeometry(geometry, holeCount) {
 if (!isObject(geometry) || !positive(geometry.lengthMm) || !Number.isInteger(geometry.columnCount)
  || geometry.columnCount < 1 || !Array.isArray(geometry.columns) || !Array.isArray(geometry.segments)
  || !Array.isArray(geometry.holes) || geometry.holes.length !== holeCount) return false;
 const {drone, slider, columnCount} = geometry;
 if (drone !== null && (!isObject(drone) || !positive(drone.L) || !Number.isInteger(drone.n) || drone.n < 1)) return false;
 if (slider !== null && (!isObject(slider) || !positive(slider.travel))) return false;
 const columns = columnCount + (drone?.n ?? 0);
 const segments = 2 * columns - (drone ? 2 : 1);
 return geometry.columns.length === columns && geometry.segments.length === segments
  && Array.from(geometry.columns).every(col => Array.isArray(col) && col.length === 2 && Array.from(col).every(Number.isFinite))
  && Array.from(geometry.segments).every(segment => segment && Number.isFinite(segment.x) && Number.isFinite(segment.y)
   && (segment.kind === 'line' && [segment.z0, segment.z1].every(Number.isFinite)
    || segment.kind === 'turn' && [segment.z, segment.ux, segment.uy, segment.sign].every(Number.isFinite)))
  && Array.from(geometry.holes).every(hole => hole && Number.isInteger(hole.column) && hole.column > 0
   && hole.column <= columnCount && positive(hole.diameter) && [hole.z, hole.angle, hole.s].every(Number.isFinite));
}

function readForecast(raw) {
 if (!isObject(raw) || !sources.includes(raw.source)) throw Error(t("Unknown prediction source."));
 const {params, audio} = readProject(raw.project);
 validatePhysicalCalibration(raw.project.audio?.calibration);
 const {geometry, bendSource} = raw;
 if (!validGeometry(geometry, params.holeCount) || ![null, 'cad', 'geometry'].includes(bendSource)) {
  throw Error(t("Invalid bend geometry or calculation source."));
 }
 return immutable({
  source: raw.source,
  createdAt: captureDate(raw.createdAt),
  conditions: conditionsText(raw.conditions),
  travel: validateTravel(raw.travel, geometry.slider),
  bendSource,
  geometry: structuredClone(geometry),
  project: {version: 1, params, audio},
  rows: readRows(raw.rows, params.holeCount + 1)
 });
}

function readTakes(takes, count) {
 if (!Array.isArray(takes)) throw Error(t("Invalid measurement take list."));
 return Array.from(takes, (take, index) => {
  const hz = take?.hz;
  if (!Array.isArray(hz) || hz.length !== count || !Array.from(hz).every(positive)) {
   throw Error(t("Take {take} must contain {count} positive frequencies.", {take: index + 1, count}));
  }
  return {conditions: conditionsText(take.conditions ?? ''), hz: [...hz]};
 });
}

function importTuningForecast(raw) {
 const {params, audio} = readProject(raw);
 const proposal = raw.forecast;
 const d = buildDesign(params);
 const measured = proposal.options?.measuredHz;
 if (!Array.isArray(proposal.rows)) throw Error(t("The proposal does not include pitches."));
 return readForecast({
  source: Array.isArray(measured) && measured.some(positive) ? 'measurement-assisted-tuning' : 'tuning-proposal',
  createdAt: proposal.created,
  conditions: proposal.conditions ?? '',
  travel: 0,
  bendSource: buildAcousticSections(d, {calibration: audio.calibration}).bend3dSource,
  geometry: snapshotGeometry(d),
  project: {version: 1, params: resolvedParams(d), audio},
  rows: proposal.rows.map(row => ({open: row?.open, predictedHz: row?.after, targetHz: row?.target}))
 });
}

export function parsePrintCheck(text) {
 let raw;
 try { raw = JSON.parse(text); } catch { throw Error(t("Invalid print validation JSON.")); }
 if (!isObject(raw) || raw.version !== 1) throw Error(t("Unknown print validation format."));
 if (raw.format === format) {
  const forecast = readForecast(raw.forecast);
  return {forecast, takes: readTakes(raw.takes, forecast.rows.length)};
 }
 if (!Object.hasOwn(raw, 'format') && isObject(raw.forecast) && isObject(raw.params)) {
  return {forecast: importTuningForecast(raw), takes: []};
 }
 throw Error(t("Unknown print validation format."));
}

export function printCheckJSON(forecast, takes = []) {
 const snapshot = readForecast(forecast);
 return JSON.stringify({format, version: 1, forecast: snapshot, takes: readTakes(takes, snapshot.rows.length)}, null, 2);
}

function sameSnapshot(a, b) {
 if (a === b) return true;
 if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-8;
 if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
 return Object.keys(a).length === Object.keys(b).length
  && Object.keys(a).every(key => Object.hasOwn(b, key) && sameSnapshot(a[key], b[key]));
}

export function matchPrintForecast(forecast, {design, audio, travel = 0}) {
 const profile = sameSnapshot(forecast.project.audio.calibration, readAudio(audio).calibration);
 if (!design) return {geometry: false, profile, travel: false};
 return {
  geometry: sameSnapshot(forecast.geometry, snapshotGeometry(design))
   && sameSnapshot(forecast.project.params, resolvedParams(design)),
  profile,
  travel: sameSnapshot(forecast.travel, travel)
 };
}

const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const frequenciesToCents = hz => 1200 * Math.log2(hz);

function summarize(values) {
 if (!values.length) return null;
 return {
  mean: mean(values.map(Math.abs)),
  worst: values.reduce((worst, value) => Math.max(worst, Math.abs(value)), 0)
 };
}

export function comparePrintCheck(forecast, takes = []) {
 const observed = readTakes(takes, forecast.rows.length);
 const measurements = observed.map(take => take.hz.map(frequenciesToCents));
 const predicted = forecast.rows.map(row => frequenciesToCents(row.predictedHz));
 const absolute = measurements.map(scale => scale.map((pitch, open) => pitch - predicted[open]));
 const errors = {
  absolute,
  fromClosed: absolute.map(scale => scale.slice(1).map(error => error - scale[0])),
  step: absolute.map(scale => scale.slice(1).map((error, i) => error - scale[i]))
 };
 const rows = forecast.rows.map((row, open) => {
  const repeated = measurements.map(scale => scale[open]);
  const min = repeated.reduce((a, b) => Math.min(a, b), Infinity);
  const max = repeated.reduce((a, b) => Math.max(a, b), -Infinity);
  const measuredHz = observed.length
   ? Math.min(2 ** (mean(repeated) / 1200), observed.reduce((top, take) => Math.max(top, take.hz[open]), 0))
   : null;
  return {
   ...row,
   measuredHz,
   absoluteCents: observed.length ? mean(errors.absolute.map(scale => scale[open])) : null,
   fromClosedCents: open && observed.length ? mean(errors.fromClosed.map(scale => scale[open - 1])) : null,
   stepCents: open && observed.length ? mean(errors.step.map(scale => scale[open - 1])) : null,
   spreadCents: observed.length > 1 ? max - min : null
  };
 });
 return {
  rows,
  summary: {
   absolute: summarize(errors.absolute.flat()),
   fromClosed: summarize(errors.fromClosed.flat()),
   step: summarize(errors.step.flat()),
   spread: summarize(rows.map(row => row.spreadCents).filter(value => value !== null))
  },
  takeCount: observed.length
 };
}
