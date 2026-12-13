import {coreMessageDetail, formatCoreMessage} from './messages.js';
import {design, geometryFor, straightDimensions, normalize, lengthAt, noteFrequency, foldOffsetLimit, limits, stoppedWhistleLayoutKey} from './design.js';
import {returnSliderEnabled} from './slider.js';
import {
 fitFoldOffsets, refineFingerings, planHoles, holeAccess, holeAngleAt, holeIntervals, holeModes, holeMouth, holeSeparated,
 tuningError, tuningTolerance
} from './holes.js';

// A fast draft uses the existing route and the real acoustic model, not a
// mesh or a second geometric approximation. Only the dragged note is fixed;
// other finger positions can follow the gesture and the new geometry.
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const pin=h=>({column:h.column,z:h.z,angle:h.angle,diameter:h.diameter});
export function resultParams(raw, d) {
 const next = {...raw, placementResolved: true, resolvedCount: d.n, foldOffsets: d.foldOffsets.slice(), holeOverrides: d.holes.map(pin)};
 if (next.legacyStoppedWhistleLayout && next.legacyStoppedWhistleLayout !== stoppedWhistleLayoutKey(next)) {
  next.legacyStoppedWhistleLayout = '';
 }
 return next;
}
function geometryAt(d,p,offsets){
 if(d.drone) return offsets.every((offset, i) => offset === d.foldOffsets[i]) ? {...d,p} : null;
 if(d.slider?.returns){
  try{return design({...p,placementResolved:true,resolvedCount:d.n,foldOffsets:offsets});}
  catch{return null;}
 }
 const g=geometryFor({...d,p},offsets);
 return g&&Object.assign(g,{note:d.note,frequency:d.frequency,modes:d.modes,cents:d.cents});
}

function placementPins(raw, base, index, patch, group = true) {
 return base.holes.map((h, i) => {
  // A resolved project stores every hole's dimensions; those are not manual locks.
  const manual = raw.placementResolved ? {} : raw.holeOverrides?.[i] ?? {};
  const {column, z, angle} = h;
  const position = i === index ? patch : group ? manual : {column, z, angle};
  const diameter = manual.diameter ?? (raw.autoHoleDiameter ? position.diameter : h.diameter);
  return diameter === undefined ? {...position} : {...position, diameter};
 });
}

function withFingerings(geometry, result) {
 const closed = result.fingerings[0];
 return closed
  ? {...geometry, ...result, frequency: closed.frequency, modes: closed.modes, cents: closed.cents}
  : {...geometry, ...result};
}

function recalculateFingerings(d, preview) {
 const fingerings = d.fingerings.map((f, i) => {
  const modes = holeModes(d, d.holes, i, preview ? 1 : 8), frequency = modes[0];
  return {...f, modes, frequency, cents: 1200 * Math.log2(frequency / f.target)};
 });
 return withFingerings(d, {fingerings});
}

function draftForEdit(base) {
 if (!base.p.legacyStoppedWhistleLayout) return base;
 return recalculateFingerings({...base, p: {...base.p, legacyStoppedWhistleLayout: ''}}, true);
}

function checkDraft(d, preview) {
 if (!d.holes.length) return d;
 const checked = recalculateFingerings(d, preview);
 return tuningError(checked) <= tuningTolerance
  && checked.fingerings.every((f, i, fingers) => !i || f.frequency > fingers[i - 1].frequency)
  ? checked : null;
}

export function finishDraft(result) {
 if (!result || result.unchanged) return result;
 const design = checkDraft(result.design, false);
 return design && {...result, design};
}

function seedHoles(g, base, index, patch) {
 const holes = [], delta = patch.z - base.holes[index].z;
 const [minD, maxDiameter] = limits.holeDiameter;
 const maxD = Math.min(maxDiameter, 2 * g.p.a - 0.2);
 for (const [i, h] of base.holes.entries()) {
  const pin = g.p.holeOverrides[i];
  const {column = h.column, angle = h.angle, z = h.z + delta} = pin;
  const diameters = pin.diameter !== undefined ? [pin.diameter] : [h.diameter, Math.min(h.diameter, 5), minD, maxD];
  let best = null, bestScore = Infinity;
  for (const diameter of new Set(diameters)) {
   const space = holeIntervals(g, diameter, {column, angle, z: pin.z})[0];
   if (!space) continue;
   const a = space.at(space.a), b = space.at(space.b), span = b.z - a.z;
   const s = Math.abs(span) < 1e-9 ? space.a : space.a + (space.b - space.a) * clamp((z - a.z) / span, 0, 1);
   const at = space.at(s);
   if (!holeSeparated(g, holes, at)) continue;
   const score = Math.abs(at.z - z) * 2 + Math.abs(at.s - h.s) * 0.1 + Math.abs(diameter - h.diameter) * 0.3;
   if (score < bestScore) {
    best = at;
    bestScore = score;
   }
  }

  if (!best && (pin.column === undefined || pin.angle === undefined)) {
   // The original tube can lose its safe band as its length changes.
   for (const space of holeIntervals(g, pin.diameter ?? h.diameter, pin)) {
    const at = space.at(clamp(h.s, space.a, space.b));
    const score = Math.abs(at.s - h.s);
    if (score < bestScore && holeSeparated(g, holes, at)) {
     best = at;
     bestScore = score;
    }
   }
  }

  if (!best) return null;
  holes.push({...best, target: h.target, manual: i === index});
 }

 return holes;
}

function tuneAt(raw, base, index, patch, group) {
 const p = {
  ...base.p,
  symmetric: raw.symmetric,
  autoFitFolds: !raw.symmetric,
  autoHoleDiameter: raw.autoHoleDiameter,
  holeOverrides: placementPins(raw, base, index, patch, group)
 };
 const offsets = raw.symmetric ? base.foldOffsets.map(() => 0) : base.foldOffsets.slice();
 const makeGeometry = os => geometryAt(base, p, os);
 let g = makeGeometry(offsets);
 if (!g) return null;

 if (!raw.symmetric && g.n > 1) {
  // Fit the anchor's acoustic distance; in group mode also encourage the
  // other holes to follow its displacement, without making them hard pins.
  const dz = patch.z - base.holes[index].z;
  const fitPins = base.holes.map(({column, z, angle}, i) => ({column, z: z + dz, angle, ...p.holeOverrides[i]}));
  const fitInput = {...g, p: {...p, holeOverrides: fitPins}};
  const fitted = fitFoldOffsets(fitInput, makeGeometry, {reference: base.holes, verify: false});
  g = makeGeometry(fitted.foldOffsets) || g;
 }

 const holes = seedHoles(g, base, index, patch);
 if (!holes) return null;
 const fingerings = base.fingerings.map((f, i) => {
  const frequency = holeModes(g, holes, i, 1, f.frequency)[0];
  return {...f, frequency, cents: 1200 * Math.log2(frequency / f.target)};
 });
 if (fingerings.some(f => !Number.isFinite(f.cents))) return null;

 // Higher modes are only needed after choosing a placement.
 const seed = {holes, fingerings, holeWarnings: [], holeWarningDetails: [], handSpan: Infinity};
 const tuned = refineFingerings(g, seed, makeGeometry, {fullModes: false});
 const d = withFingerings(tuned.geometry, tuned.result), actual = d.fingerings;
 if (!actual.every((f, i) => Number.isFinite(f.cents) && (!i || f.frequency > actual[i - 1].frequency)) || tuningError(d) > tuningTolerance) {
  return null;
 }
 return d;
}

function retuneAtGeometry(g) {
 try {
  const seed = planHoles(g, {fullModes: false, wideDiameters: true});
  const {result} = refineFingerings(g, seed, () => g, {fitFolds: false, fullModes: false});
  return withFingerings(g, result);
 } catch {
  return null;
 }
}

// The physical height is monotone in this offset, but can reach a plateau.
// For snapping, bound the search by the last buildable geometry along the drag.
function geometryAtHeight(base, p, index, target, nearest = false) {
 const oldOffset = base.foldOffsets[index], offsets = base.foldOffsets.slice();
 const lower = target < base.upperZ[index];
 let lo = lower ? -foldOffsetLimit : oldOffset;
 // In a three-tube route positive offsets have the same physical height.
 const maxOffset = base.n === 3 ? Math.max(0, oldOffset) : foldOffsetLimit;
 let hi = lower ? oldOffset : maxOffset;
 for (let i = 0; i < 32; i++) {
  offsets[index] = (lo + hi) * 0.5;
  if (straightDimensions(base, offsets).upperZ[index] < target) lo = offsets[index];
  else hi = offsets[index];
 }

 offsets[index] = (lo + hi) * 0.5;
 if (base.slider?.returns) {
  // The bore constrictions change the tuned length with the fold. Use the
  // fixed-length inverse as an initial guess and correct with tuned plans.
  let best = base, previous = base, previousOffset = oldOffset;
  for (let i = 0; i < 10; i++) {
   const offset = offsets[index];
   if (Math.abs(offset - previousOffset) < 1e-6) break;
   const candidate = geometryAt(base, p, offsets.slice());
   if (!candidate) {
    offsets[index] = (offset + previousOffset) * 0.5;
    continue;
   }
   const delta = target - candidate.upperZ[index];
   if (Math.abs(delta) < Math.abs(target - best.upperZ[index])) best = candidate;
   if (Math.abs(delta) <= 0.1) return candidate;
   const slope = (candidate.upperZ[index] - previous.upperZ[index]) / (offset - previousOffset);
   if (!(slope > 1e-5)) break;
   previous = candidate;
   previousOffset = offset;
   offsets[index] = clamp(offset + delta / slope, lower ? -foldOffsetLimit : oldOffset, lower ? oldOffset : maxOffset);
  }
  return nearest || Math.abs(target - best.upperZ[index]) <= 0.1 ? best : null;
 }
 const exact = geometryAt(base, p, offsets);
 if (exact && (nearest || Math.abs(exact.upperZ[index] - target) <= 0.1)) return exact;
 if (!nearest) return null;

 let good = oldOffset, bad = offsets[index], closest = geometryAt(base, p, base.foldOffsets);
 for (let i = 0; i < 24; i++) {
  offsets[index] = (good + bad) * 0.5;
  const candidate = geometryAt(base, p, offsets.slice());
  if (candidate) {
   closest = candidate;
   good = offsets[index];
  } else {
   bad = offsets[index];
  }
 }
 return closest;
}

function searchFold(base, p, index, distance, requestedHeight, samples) {
 const old = base.upperZ[index], direction = Math.sign((requestedHeight ?? old) - old);
 const min = direction > 0 ? old : geometryAtHeight(base, p, index, 0, true).upperZ[index];
 const max = direction < 0 ? old : geometryAtHeight(base, p, index, p.height, true).upperZ[index];
 const intervals = Math.min(12, Math.max(1, Math.ceil((max - min) / 4)));
 const step = (max - min) / intervals;
 const attempts = [], seen = new Set();
 const tryHeight = height => {
  const z = clamp(height, min, max), key = z.toFixed(3);
  if (seen.has(key)) return;
  seen.add(key);
  if (!samples.has(z)) {
   if (samples.size >= 64) samples.delete(samples.keys().next().value);
   samples.set(z, retuneAtGeometry(geometryAtHeight(base, p, index, z, true)));
  }

  const d = samples.get(z);
  if (d) {
   const error = tuningError(d);
   if (Number.isFinite(error)) attempts.push({d, z, error, distance: distance(d)});
  }
 };

 const compare = (a, b) => a.error <= tuningTolerance && b.error <= tuningTolerance
  ? a.distance - b.distance || a.error - b.error : a.error - b.error;
 tryHeight(requestedHeight ?? old);
 for (let i = 0; i <= intervals; i++) tryHeight(min + i * step);

 // Search near the closest tuned height and also near a low-error sample:
 // a narrow playable interval can lie between two untuned coarse samples.
 for (const divisor of [2, 4, 8]) {
  attempts.sort(compare);
  const close = attempts[0], promising = attempts.find(a => a.error > tuningTolerance);
  const otherSide = requestedHeight === undefined ? attempts[1] : attempts.find(a => a.error <= tuningTolerance
   && (a.z - requestedHeight) * (close.z - requestedHeight) < 0);
  for (const {z} of new Set([close, otherSide, promising].filter(Boolean))) {
   tryHeight(z - step / divisor);
   tryHeight(z + step / divisor);
  }
 }

 const best = attempts.sort(compare)[0];
 return best?.error <= tuningTolerance ? best.d : null;
}

function foldSamples(samples, key) {
 if (!samples) return new Map();
 if (!samples.has(key)) samples.set(key, new Map());
 return samples.get(key);
}

function replanInColumn(raw, base, index, {column, z, angle}, samples) {
 const holeOverrides = placementPins(raw, base, index, {column, angle});
 const p = {...base.p, autoFitFolds: true, placementResolved: false, autoHoleDiameter: raw.autoHoleDiameter, holeOverrides};
 const fold = Math.floor(((column === 1 ? base.holes[index].column : column) - 2) / 2);
 const heights = foldSamples(samples, `${index}:${column}:${angle}`);
 return searchFold(base, p, fold, d => Math.abs(d.holes[index].z - z), undefined, heights);
}

export function rotateHole(raw,base,index,angle){
 const next=holeAngleAt(base,index,angle);if(!next)return null;
 const holes=base.holes.map((q,i)=>i===index?next:q),mouths=holes.map(q=>holeMouth(base,q));
 const handSpan=Math.max(0,...mouths.flatMap((a,i)=>mouths.slice(i+1).map(b=>Math.hypot(...a.map((v,j)=>v-b[j])))));
 const holeWarningDetails = (base.holeWarningDetails ?? base.holeWarnings ?? []).filter(w => w.key !== 'holes.handSpan');
 if (handSpan > base.p.handSpan + 1) holeWarningDetails.push(coreMessageDetail('holes.handSpan', {span: handSpan, desired: base.p.handSpan}));
 const d = {...base, holes, handSpan, holeWarningDetails, holeWarnings: holeWarningDetails.map(formatCoreMessage)};
 if(tuningError(d)>tuningTolerance)return null;
 return {design:d,params:resultParams(raw,d)};
}

const ZERO_TUNE_STEPS = [12, 6, 3, 1.5, 0.8, 0.4, 0.2, 0.1, 0.05, 0.02, 0.008, 0.003];

// Fine-tune one hole (index >= 0) or all holes (index === null) as close to 0 cents as possible
// while preserving each hole's tube column, angle, and diameter (unless auto-diameter fallback is needed).
export function zeroTuneHoles(raw, base, {index = null} = {}) {
 if (!base?.holes?.length) return null;
 if (index !== null && (!Number.isInteger(index) || index < 0 || index >= base.holes.length)) return null;
 // Archived stopped whistles may store the automatically generated zero offsets.
 const legacyDefaultFolds = base.p.legacyStoppedWhistleLayout && base.foldOffsets.every(offset => offset === 0);
 base = draftForEdit(base);

 const holeError = d => Math.max(0, ...(d?.fingerings?.slice(1) || []).map(f => Math.abs(f.cents)));
 const prevMax = tuningError(base);
 const prevFocus = index !== null ? Math.abs(base.fingerings[index + 1]?.cents ?? Infinity) : holeError(base);
 const runPass = (pins, {fitFolds = false, autoHoleDiameter = false} = {}) => {
  const p = {
   ...base.p,
   symmetric: raw.symmetric,
   autoFitFolds: fitFolds,
   autoHoleDiameter,
   holeOverrides: pins
  };
  const makeGeometry = os => geometryAt(base, p, os);
  const g = makeGeometry(base.foldOffsets.slice());
  if (!g) return null;
  const seed = {
   holes: base.holes.map(h => ({...h})),
   fingerings: base.fingerings.map(f => ({...f})),
   holeWarnings: [],
   holeWarningDetails: [],
   handSpan: base.handSpan
  };
  const tuned = refineFingerings(g, seed, makeGeometry, {
   fitFolds,
   fullModes: true,
   tolerance: 0.02,
   steps: ZERO_TUNE_STEPS,
   passes: 4
  });
  return withFingerings(tuned.geometry, tuned.result);
 };

 const buildPins = ({allowDiameter = false} = {}) => base.holes.map((h, i) => {
  const manual = raw.placementResolved ? {} : raw.holeOverrides?.[i] ?? {};
  const active = index === null || i === index;
  const pin = {column: h.column, angle: h.angle};
  if (!active) pin.z = h.z;
  if (!active || !allowDiameter || manual.diameter !== undefined) pin.diameter = h.diameter;
  return {...pin, ...manual};
 });

 const metric = d => index !== null ? Math.abs(d.fingerings[index + 1]?.cents ?? Infinity) : holeError(d);
 const canFitFolds = raw.autoFitFolds && !raw.symmetric && base.n > 1 && !base.drone
  && (!raw.foldOffsets?.length || legacyDefaultFolds);
 let best = runPass(buildPins(), {fitFolds: false, autoHoleDiameter: false});
 if (best && metric(best) > 0.25 && canFitFolds) {
  const withFolds = runPass(buildPins(), {fitFolds: true, autoHoleDiameter: false});
  if (withFolds && metric(withFolds) + 1e-4 < metric(best) && tuningError(withFolds) <= Math.max(tuningTolerance, tuningError(best))) {
   best = withFolds;
  }
 }
 if (best && metric(best) > 0.25 && raw.autoHoleDiameter) {
  const withDiam = runPass(buildPins({allowDiameter: true}), {fitFolds: canFitFolds, autoHoleDiameter: true});
  if (withDiam && metric(withDiam) + 1e-4 < metric(best) && tuningError(withDiam) <= Math.max(tuningTolerance, tuningError(best))) {
   best = withDiam;
  }
 }
 if (!best) return null;

 const nextMax = tuningError(best);
 const nextFocus = metric(best);
 const improved = nextFocus < prevFocus - 1e-3 && nextMax <= Math.max(tuningTolerance, prevMax + 1e-3);
 const moved = best.holes.some((h, i) =>
  Math.abs(h.z - base.holes[i].z) > 1e-4 || Math.abs(h.diameter - base.holes[i].diameter) > 1e-4
 ) || best.foldOffsets.some((offset, i) => Math.abs(offset - base.foldOffsets[i]) > 1e-4);
 if (!improved || !moved) {
  return {
   design: base,
   params: raw,
   unchanged: true,
   prevError: prevFocus,
   nextError: prevFocus,
   scope: index === null ? 'all' : 'single',
   index
  };
 }
 return {
  design: best,
  params: resultParams(raw, best),
  unchanged: false,
  prevError: prevFocus,
  nextError: nextFocus,
  scope: index === null ? 'all' : 'single',
  index
 };
}

// Change a single hole's diameter in place (fast 2D draft) and automatically retune its Z
// along the same tube to preserve pitch.
export function resizeHole(raw, base, index, diameter, {group = true} = {}) {
 if (!base?.holes?.[index]) return null;
 base = draftForEdit(base);
 const [minD, maxLimit] = limits.holeDiameter;
 const maxD = Math.min(maxLimit, 2 * base.p.a - 0.2);
 const targetD = diameter === null ? raw.holeDiameter : Number(diameter);
 if (!Number.isFinite(targetD) || targetD < minD - 1e-9 || targetD > maxD + 1e-9) return null;
 const clampedD = clamp(targetD, minD, maxD);

 const h = base.holes[index];
 const line = base.segments[(h.column - 1) * 2];
 const access = holeAccess(base, line, h.angle, clampedD);
 if (!access) return {blocked: 'access', diameter: clampedD, column: h.column};

 const space = holeIntervals(base, clampedD, {column: h.column, angle: h.angle})[0];
 if (!space) return {blocked: 'bounds', diameter: clampedD, column: h.column};

 const nextHoles = base.holes.map((q, i) => {
  if (i !== index) return {...q};
  const z = clamp(q.z, space.zLow, space.zHigh);
  const a = space.at(space.a), b = space.at(space.b), span = b.z - a.z;
  const s = Math.abs(span) < 1e-9 ? space.a : space.a + (space.b - space.a) * clamp((z - a.z) / span, 0, 1);
  return {...space.at(s), target: q.target, manual: true};
 });
 const otherHoles = nextHoles.filter((_, i) => i !== index);
 if (!holeSeparated(base, otherHoles, nextHoles[index])) {
  return {blocked: 'clearance', diameter: clampedD, column: h.column};
 }

 const fingerings = base.fingerings.map((f, i) => {
  const modes = holeModes(base, nextHoles, i, 8, f.frequency);
  const frequency = modes[0];
  return {...f, modes, frequency, cents: 1200 * Math.log2(frequency / f.target)};
 });
 if (fingerings.some(f => !Number.isFinite(f.cents))) return null;

 const runResize = ({fitFolds = false, moveAll = false} = {}) => {
  const pins = nextHoles.map((q, i) => {
   const pin = {column: q.column, angle: q.angle, diameter: q.diameter};
   if (!moveAll && i !== index) pin.z = q.z;
   return pin;
  });
  const p = {
   ...base.p,
   symmetric: raw.symmetric,
   autoFitFolds: fitFolds,
   autoHoleDiameter: false,
   holeOverrides: pins
  };
  const makeGeometry = os => geometryAt(base, p, os);
  const g = makeGeometry(base.foldOffsets.slice());
  if (!g) return null;
  const tuned = refineFingerings(g, {
   holes: nextHoles.map(q => ({...q})),
   fingerings,
   holeWarnings: [],
   holeWarningDetails: [],
   handSpan: base.handSpan
  }, makeGeometry, {
   fitFolds,
   fullModes: true,
   tolerance: 0.05,
   steps: ZERO_TUNE_STEPS,
   passes: 3
  });
  return withFingerings(tuned.geometry, tuned.result);
 };

 let best = runResize({fitFolds: false, moveAll: false});
 if ((!best || tuningError(best) > 0.35) && group) {
  const movedAll = runResize({fitFolds: false, moveAll: true});
  if (movedAll && (!best || tuningError(movedAll) < tuningError(best))) best = movedAll;
 }
 if ((!best || tuningError(best) > tuningTolerance) && !raw.symmetric && base.n > 1 && !base.drone) {
  const withFolds = runResize({fitFolds: true, moveAll: group});
  if (withFolds && (!best || tuningError(withFolds) < tuningError(best))) best = withFolds;
 }
 if (!best) return null;

 return {
  design: best,
  params: resultParams({...raw, autoFitFolds: best.p.autoFitFolds}, best),
  diameter: clampedD,
  isAuto: diameter === null,
  index
 };
}
export function solvePlacement(raw, base, index, patch, {
 group = true, nearest = true, full = nearest, preview = false, samples
} = {}) {
 if (!base.holes[index] || !Number.isInteger(patch.column) || patch.column < 1 || patch.column > base.n
  || !Number.isFinite(patch.z) || !Number.isFinite(patch.angle) || patch.angle < 0 || patch.angle >= 360) return null;
 const original = base.holes[index];
 if (patch.column === original.column && Math.abs(patch.z - original.z) < 1e-8 && patch.angle !== original.angle) {
  return rotateHole(raw, base, index, patch.angle);
 }
 base = draftForEdit(base);
 const wrap = d => ({
  design: d,
  params: resultParams({...raw, autoFitFolds: d.p.autoFitFolds}, d),
  requested: patch,
  unchanged: d === base,
  snapped: Math.abs(d.holes[index].z - patch.z) > 0.051 || d.holes[index].column !== patch.column || d.holes[index].angle !== patch.angle
 });
 const tryTarget = target => {
  const d = base.drone ? null : tuneAt(raw, base, index, target, group);
  return d && checkDraft(d, preview);
 };
 const exact = tryTarget(patch);
 if (exact) return wrap(exact);
 const holeOverrides = placementPins(raw, base, index, patch);
 if (full && group) {
  // A full replan can choose different tubes for the other notes.
  const foldOffsets = raw.symmetric ? [] : base.foldOffsets;
  try {
   const d = design({...raw, placementResolved: false, autoFitFolds: !raw.symmetric, count: base.n, foldOffsets, holeOverrides});
   if (tuningError(d) <= tuningTolerance) return wrap(d);
  } catch {}
 }
 if (!nearest) return null;

 const maxZ = raw.height - raw.headReserve;
 const heights = [2, 5, 10, 20].flatMap(delta => [patch.z - delta, patch.z + delta]);
 const diameter = holeOverrides[index].diameter ?? limits.holeDiameter[0];
 const band = holeIntervals(base, diameter, {column: patch.column, angle: patch.angle})[0];
 if (band) heights.push(clamp(patch.z, band.zLow, band.zHigh));
 const nearby = [...new Set(heights)].filter(z => z >= 0 && z <= maxZ && Math.abs(z - patch.z) > 0.05);
 nearby.sort((a, b) => Math.abs(a - patch.z) - Math.abs(b - patch.z));
 let best = null;
 for (const z of nearby.slice(0, raw.symmetric ? 9 : 5)) {
  best = tryTarget({...patch, z});
  if (best) break;
 }

 const transfer = patch.column !== original.column;
 const line = base.segments[(patch.column - 1) * 2];
 if (transfer && group && !raw.symmetric && !base.drone && holeAccess(base, line, patch.angle, diameter)
  && (!best || Math.abs(best.holes[index].z - patch.z) > 2)) {
  const replanned = replanInColumn(raw, base, index, patch, samples);
  if (replanned && (!best || Math.abs(replanned.holes[index].z - patch.z) < Math.abs(best.holes[index].z - patch.z))) {
   best = checkDraft(replanned, preview) ?? best;
  }
 }

 if (best) return wrap(best);
 if (!transfer && base.p.symmetric === raw.symmetric && tuningError(base) <= tuningTolerance) return wrap(base);
 return null;
}
// With fixed pitch and acoustic length, symmetric height is not an independent
// continuous variable. Select the nearest feasible count; never stretch the
// acoustic path. User can also explicitly select the number of straight tubes.
export function symmetricHeight(raw,target,{count=0}={}){
 const p=normalize({...raw,symmetric:true,placementResolved:false,foldOffsets:[],holeOverrides:[]}),candidates=[];
 if(returnSliderEnabled(p)){
  let best=null;
  for(let n=3;n<=37;n+=2){
   if(count&&n!==count)continue;
   const next={...raw,symmetric:true,placementResolved:false,autoFitFolds:false,foldOffsets:[],holeOverrides:[],count:n};
   try {
    const d=design(next);
    if(!best||Math.abs(d.inlet-target)<Math.abs(best.design.inlet-target)){
     best={design:d,params:resultParams(next,d),requestedHeight:target};
    }
   }catch{}
  }
  return best;
 }
 for(let n=1;n<=37;n+=2){if(count&&n!==count)continue;let L;try{L=p.mode==='note'?lengthAt(p,noteFrequency(p.note,p.a4),n-1):p.length;}catch{continue;}
  const {regular,inlet}=straightDimensions({p,L,n},Array((n-1)/2).fill(0));
  if(regular<1||inlet+p.headReserve>p.height)continue;candidates.push({n,inlet});
 }
 candidates.sort((a,b)=>Math.abs(a.inlet-target)-Math.abs(b.inlet-target));
 for(const c of candidates.slice(0,7)){try{const next={...raw,symmetric:true,placementResolved:false,autoFitFolds:false,foldOffsets:[],holeOverrides:[],count:c.n},d=design(next);if(tuningError(d)<=tuningTolerance)return {design:d,params:resultParams(next,d),requestedHeight:target};}catch{}}
 return null;
}

export function replanCount(raw,count,{keepAuto=false, details=false}={}){
 const next = {...raw, placementResolved: false, count, countFromFold: false, foldOffsets: [],
  holeOverrides: raw.placementResolved ? [] : raw.holeOverrides ?? []};
 let cause;
 const tryOffsets = foldOffsets => {
  try {
   const d = design({...next, foldOffsets});
   if (tuningError(d) <= tuningTolerance) return {design: d, params: resultParams(keepAuto ? {...next, count: 0} : next, d)};
  } catch (error) {
   if (!cause?.message) cause = error;
  }
  return null;
 };
 const unavailable = () => details ? {
  unchanged: true, reason: cause?.message ?? '',
  ...(cause?.messageDetail ? {reasonDetail: cause.messageDetail} : {})
 } : null;
 const symmetric=tryOffsets([]);if(symmetric||raw.symmetric||count<5||!raw.autoFitFolds)return symmetric || unavailable();
 // A new count may have no feasible note arrangement with equal heights.
 // Before refusing it, try a few staggered starts using all available folds.
 const pairs=(count-1)/2;
 for(const amplitude of [12,-12,24,-24,36,-36]){
  const result=tryOffsets(Array.from({length:pairs},(_,i)=>amplitude*(2*i/(pairs-1)-1)));if(result)return result;
 }
 return unavailable();
}

// Dragging a tube end changes its shared U-turn. The other lengths are
// redistributed by the same geometry owner, preserving total acoustic length.
export function replanFoldHeight(raw, base, index, target, {nearest = true, preview = false, samples} = {}) {
 if (raw.symmetric || base.drone || !Number.isFinite(target) || !Number.isInteger(index)
  || index < 0 || index >= base.foldOffsets.length) return null;
 base = draftForEdit(base);
 const holeOverrides = placementPins(raw, base);
 const p = {
  ...base.p, autoFitFolds: true, symmetric: false, holeOverrides, placementResolved: false,
  autoHoleDiameter: raw.autoHoleDiameter ?? base.p.autoHoleDiameter
 };
 const g = geometryAtHeight(base, p, index, target, nearest);
 if (!g) return null;

 // Keep the edited layout when possible. If that fails, allow the other tubes
 // to take holes that no longer fit at the requested height.
 const sameTubes = base.holes.map(({column, angle}, i) => ({column, angle, ...holeOverrides[i]}));
 let d = retuneAtGeometry({...g, p: {...p, holeOverrides: sameTubes}});
 if (!(d && tuningError(d) <= tuningTolerance)) d = retuneAtGeometry(g);
 if (!(d && tuningError(d) <= tuningTolerance) && nearest) {
  d = searchFold(base, p, index, q => Math.abs(q.upperZ[index] - target), target, foldSamples(samples, `fold:${index}`));
 }

 if (!(d && tuningError(d) <= tuningTolerance)) return null;
 d = checkDraft(d, preview);
 if (!d) return null;
 const actualHeight = d.upperZ[index];
 return {
  design: d,
  params: resultParams({...raw, autoFitFolds: true}, d),
  requestedHeight: target,
  actualHeight,
  snapped: Math.abs(actualHeight - target) > 0.1,
  unchanged: Math.abs(actualHeight - base.upperZ[index]) < 0.001
 };
}
