import {t, formatNumber} from './i18n.js';
// Telescoping exit extension. The narrow insert is included in the acoustic
// transfer matrix; overlap is never counted twice. All dimensions in mm.
import {front, cyl, mul, noteName} from './design.js';

const overlap = 12;
const flange = 2.5;
const insertWall = 1;
const axialClearance = 0.6;

export const returnSliderEnabled = p => p.sliderSteps > 0 && p.sliderKind !== 'end';

export function returnSliderPlan(p, n) {
 const pairs = p.sliderKind === 'uauto' ? (n - 1) / 2 : p.sliderKind === 'uu' ? 2 : p.sliderPairs || 1;
 const q = 2 * pairs;
 if (pairs < 1 || n < q + 1) throw Error(t("The selected slide requires at least {count} straight tubes.", {count: Math.max(3, q + 1)}));
 const outer = p.a - p.sliderClearance;
 const inner = outer - insertWall;
 if (inner <= 1) throw Error(t("The bore is too narrow for the slide sockets."));
 const legs = Array.from({length: q}, (_, i) => n - q - 1 + i);
 const shoulderZ = -axialClearance;
 const web = Math.max(1.2, 2 * p.extrusionWidth);
 const taper = p.a - inner;
 const neck = Math.max(p.wall, web + taper + 0.6);
 const z = shoulderZ - neck;
 const turnHeight = p.floorResolved + p.R + Math.max(p.a, p.turnOuter - p.wall);
 return {
  kind: p.sliderKind, pairs, q, legs, outer, inner, overlap,
  web, taper, taperSteps: 8,
  clearance: p.sliderClearance, axialClearance, baseHeight: turnHeight + neck,
  z, shoulderZ, turnHeight
 };
}

// Coordinates in the nominal installed path at the top face of the moving
// plinth. Directed line lengths also work with the solver's zero-height datum.
export function returnSliderStations(segments, p, slider) {
 let s = 0;
 const returns = [];
 for (let i = 0; i < segments.length; i++) {
  const seg = segments[i];
  if (seg.kind === 'line') {
   const column = i / 2;
   s += (seg.z1 - seg.z0) * (column % 2 ? 1 : -1);
   continue;
  }
  const arc = Math.PI * p.R;
  if (seg.moving) {
   const neck = slider.shoulderZ - seg.z;
   returns.push({column: (i - 1) / 2, z: seg.z, socketZ: 0, shoulderZ: slider.shoulderZ,
    s0: s - neck, s1: s + arc + neck});
  }
  s += arc;
 }
 return returns;
}

function changeImpedance(phase, from, to) {
 const sin = Math.sin(phase), cos = Math.cos(phase);
 const factor = (from / to) ** 2;
 return Math.atan2((factor - 1) * sin * cos, cos * cos + factor * sin * sin);
}

function throughTaper(phase, k, from, to, {taper, taperSteps}) {
 const step = k * taper / taperSteps;
 let previous = from;
 for (let i = 0; i < taperSteps; i++) {
  const radius = from + (to - from) * (i + 0.5) / taperSteps;
  phase += changeImpedance(phase, previous, radius) + step;
  previous = radius;
 }
 return phase + changeImpedance(phase, previous, to);
}

// Quarter-wave phase of the same ordered cylinders used by sliderResponse.
// Tracking the phase continuously lets the solver distinguish the fundamental
// from a higher mode even when testing very long candidate ducts.
function returnPhase(p, slider, n, L, travel, frequency, regularDelta = 0) {
 const k = 2 * Math.PI * frequency / (p.speed * 1000);
 const [, , C, D] = front(p, frequency);
 let phase = Math.atan2(C / (Math.PI * p.a * p.a), D);
 let cursor = p.joint;
 const exposed = slider.tenon - travel;
 const narrowLength = slider.tenon + slider.web;
 for (const turn of slider.returns) {
  const lengthShift = (turn.column + 1) * regularDelta;
  const start = turn.s0 + turn.column * p.bendCorrection + lengthShift;
  const end = turn.s1 + (turn.column + 1) * p.bendCorrection + lengthShift;
  phase += k * (start - exposed - cursor);
  phase += changeImpedance(phase, p.a, slider.inner) + k * narrowLength;
  phase = throughTaper(phase, k, slider.inner, p.a, slider);
  phase += k * (end - start - 2 * (slider.web + slider.taper));
  phase = throughTaper(phase, k, p.a, slider.inner, slider) + k * narrowLength;
  phase += changeImpedance(phase, slider.inner, p.a);
  cursor = end + exposed;
 }
 return phase + k * (L + n * regularDelta - cursor + (n - 1) * p.bendCorrection + p.endCorrection * p.a);
}

function bisect(lo, hi, value, iterations = 37) {
 for (let i = 0; i < iterations; i++) {
  const middle = (lo + hi) / 2;
  if (value(middle) < 0) lo = middle;
  else hi = middle;
 }
 return (lo + hi) / 2;
}

export function tuneReturnSlider(p, target, n, slider, datum, maxTravel) {
 const upper = target, lower = upper * 2 ** (-p.sliderSteps / 12);
 const quarterWave = Math.PI / 2;
 const printTravel = p.height - slider.baseHeight - slider.overlap - slider.axialClearance;
 const max = Math.min(maxTravel, printTravel);
 if (lower < 15) throw Error(t("The lowest slide note must be at least 15 Hz."));
 const travelError = () => Error(printTravel <= maxTravel
  ? t("The moving assembly exceeds the printer's Z height for this range. Reduce the range or increase the number of moving bends.")
  : t("The body leaves too little room for moving bend travel and overlap. Reduce the range or increase the number of moving bends."));
 if (!(max > 0)) throw travelError();

 const at = travel => {
  const candidate = {...slider, returns: datum.returns, tenon: slider.overlap + slider.axialClearance + travel};
  const equation = regular => returnPhase(p, candidate, n, datum.L, 0, upper, regular) - quarterWave;
  // The straight-length datum is independent of bed fit. Validate the actual
  // body after solving; the root here may lie just beyond its printable bound.
  const limit = 2 * p.speed * 1000 / (upper * n) + p.height;
  const regular = bisect(-limit, limit, equation);
  return {candidate, regular, value: returnPhase(p, candidate, n, datum.L, travel, lower, regular) - quarterWave};
 };

 let lo = 0, hi = 0;
 const intervals = Math.max(1, Math.ceil(max));
 for (let i = 1; i <= intervals; i++) {
  const travel = max * i / intervals;
  if (at(travel).value >= 0) { hi = travel; break; }
  lo = travel;
 }
 if (!(hi > lo)) throw travelError();
 const travel = bisect(lo, hi, x => at(x).value);
 const {candidate, regular} = at(travel);
 const L = datum.L + n * regular;
 const returns = datum.returns.map(turn => ({
  ...turn, s0: turn.s0 + (turn.column + 1) * regular, s1: turn.s1 + (turn.column + 1) * regular
 }));
 const result = {...candidate, L, upper, lower, travel, returns};
 result.stops = Array.from({length: p.sliderSteps + 1}, (_, i) => {
  const frequency = upper * 2 ** (-i / 12);
  const position = i === 0 ? 0 : i === p.sliderSteps ? travel
   : bisect(0, travel, x => returnPhase(p, result, n, L, x, frequency) - quarterWave);
  return {note: noteName(frequency, p.a4).note, frequency, travel: position};
 });
 return result;
}

function wideAt(p, f, T, ri) {
 const k = 2 * Math.PI * f / (p.speed * 1000);
 const [, , C, D] = front(p, f);
 const [, bn, , dn] = cyl(k, T + flange + p.endCorrection * ri, ri);
 const z = 1 / (Math.PI * p.a * p.a);
 const A = D * dn - C * bn;
 const B = C * z * dn + D * bn / z;
 const phase = Math.atan2(A, B);
 if (!(phase > 0 && phase < Math.PI)) return NaN;
 return phase / k;
}

export function sliderTuning(p, target, bends) {
 if (!p.sliderSteps) return null;
 const ri = p.a - p.sliderClearance - insertWall;
 if (ri <= 1) throw Error(t("The bore is too narrow for the slider insert."));
 if (p.mode !== 'note') throw Error(t("Choose tuning by note for a slider."));

 const low = target * 2 ** (-p.sliderSteps / 12);
 const eq = x => wideAt(p, low, overlap + x, ri) - wideAt(p, target, overlap + x, ri) - x;
 let lo = 0, hi = 0;
 if (!(eq(lo) > 0)) throw Error(t("Could not calculate the slider's highest note."));

 // Solve the acoustic stroke first. The upright print height is checked
 // against the solved length, including cases between integer scan steps.
 for (let x = 1; x <= 800; x += 1) {
  const v = eq(x);
  if (!Number.isFinite(v)) break;
  if (v <= 0) {
   hi = x;
   break;
  }
  lo = x;
 }
 if (!(hi > lo)) {
  throw Error(t("Could not calculate the telescoping outlet travel for this range. Reduce the range or select U-auto."));
 }

 const travel = bisect(lo, hi, x => -eq(x), 45);
 const T = overlap + travel;
 const height = T + flange;
 if (height > p.height) {
  throw Error(t("The telescoping outlet requires {height} mm on Z, with {available} mm available. Reduce the range or select U-auto.", {height: formatNumber(height, {minimumFractionDigits: 1, maximumFractionDigits: 1}), available: formatNumber(p.height)}));
 }
 const L = p.joint + T + wideAt(p, target, T, ri) - bends * p.bendCorrection;
 const stops = Array.from({length: p.sliderSteps + 1}, (_, i) => {
  const f = target * 2 ** (-i / 12);
  return {
   note: noteName(f, p.a4).note,
   frequency: f,
   travel: Math.max(0, Math.min(travel, wideAt(p, f, T, ri) - wideAt(p, target, T, ri)))
  };
 });

 return {
  kind: 'end',
  L,
  travel,
  tenon: T,
  overlap,
  flange,
  outer: p.a - p.sliderClearance,
  inner: ri,
  flangeRadius: p.outer / 2,
  stops,
  upper: target,
  lower: low
 };
}

export function sliderResponse(d, x, f) {
 const p = d.p;
 const s = d.slider;
 if (s.returns) return Math.cos(returnPhase(p, s, d.n, d.L, x, f));
 const k = 2 * Math.PI * f / (p.speed * 1000);
 const wide = d.L - p.joint - s.tenon + x + (d.n - 1) * p.bendCorrection;
 return mul(
  mul(front(p, f), cyl(k, wide, p.a)),
  cyl(k, s.tenon + s.flange + p.endCorrection * s.inner, s.inner)
 )[3];
}

export function sliderModes(d, x, n = 8) {
 const s = d.slider;
 x = Math.max(0, Math.min(s.travel, x));
 const step = s.lower / 32;
 let lo = 0;
 let vl = sliderResponse(d, x, 0);
 const roots = [];

 for (let hi = step; hi < s.upper * (n * 5 + 5) && roots.length < n; hi += step) {
  const vh = sliderResponse(d, x, hi);
  if (vl * vh <= 0) {
   let a = lo;
   let b = hi;
   let va = vl;
   for (let j = 0; j < 35; j++) {
    const m = (a + b) / 2;
    const v = sliderResponse(d, x, m);
    if (v * va > 0) {
     a = m;
     va = v;
    } else {
     b = m;
    }
   }
   roots.push((a + b) / 2);
  }
  lo = hi;
  vl = vh;
 }
 return roots;
}

// Axisymmetric solid with shoulder/flange. Generate closed oriented rings;
// print orientation: flange at z=0. Assembly transformation flips about X
// only if necessary; here the insert already points up into the outlet.
export function sliderMesh(s, {facets = 96, x = 0, y = 0, z = 0} = {}) {
 const rings = [
  [s.inner, 0],
  [s.flangeRadius, 0],
  [s.flangeRadius, s.flange],
  [s.outer, s.flange],
  [s.outer, s.flange + s.tenon],
  [s.inner, s.flange + s.tenon]
 ];
 const pts = new Float32Array(rings.length * facets * 3);
 let i = 0;
 for (const [r, h] of rings) {
  for (let k = 0; k < facets; k++) {
   const a = 2 * Math.PI * k / facets;
   pts[i++] = x + r * Math.cos(a);
   pts[i++] = y + r * Math.sin(a);
   pts[i++] = z + h;
  }
 }

 const out = new Float32Array(rings.length * facets * 18);
 let o = 0;
 const copy = (r, k) => {
  const idx = (r * facets + k % facets) * 3;
  out.set(pts.subarray(idx, idx + 3), o);
  o += 3;
 };
 for (let r = 0; r < rings.length; r++) {
  const q = (r + 1) % rings.length;
  for (let k = 0; k < facets; k++) {
   copy(r, k);
   copy(q, k + 1);
   copy(q, k);
   copy(r, k);
   copy(r, k + 1);
   copy(q, k + 1);
  }
 }
 return out;
}
