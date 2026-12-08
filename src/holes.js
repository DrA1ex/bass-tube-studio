import {t, formatNumber} from './i18n.js';
// Side-branch acoustic transfer matrices, adapted from the upstream MIT model.
import {front, noteFrequency, noteName, foldOffsetLimit, limits} from './design.js';
import {rayHullDistance} from './layout.js';
import {droneFingerClearance} from './drone-layout.js';
import {openToneholeRadiation, toneholeInnerCorrection} from './tonehole.js';

export const scales = {
 major: [2, 4, 5, 7, 9, 11, 12, 14],
 natural_minor: [2, 3, 5, 7, 8, 10, 12, 14],
 melodic_minor: [2, 3, 5, 7, 9, 11, 12, 14],
 pentatonic: [3, 5, 7, 10, 12, 15, 17, 19],
 major_pentatonic: [2, 4, 7, 9, 12, 14, 16, 19],
 harmonic_minor: [2, 3, 5, 7, 8, 11, 12, 14],
 dorian: [2, 3, 5, 7, 9, 10, 12, 14],
 phrygian: [1, 3, 5, 7, 8, 10, 12, 13],
 lydian: [2, 4, 6, 7, 9, 11, 12, 14],
 mixolydian: [2, 4, 5, 7, 9, 10, 12, 14],
 blues: [3, 5, 6, 7, 10, 12, 15, 17],
 chromatic: [1, 2, 3, 4, 5, 6, 7, 8]
};

export function holeSteps(p) {
 return p.scale === 'custom' ? p.customSteps : scales[p.scale].slice(0, p.holeCount);
}

function openHoleLength(p, radius) {
 if (!p.whistle || p.termination !== 'stopped' || p.legacyStoppedWhistleLayout) return p.wall + 0.6 * radius;
 return p.wall + toneholeInnerCorrection(radius, p.a) + openToneholeRadiation * radius;
}

function sortHoles(holes, p) {
 const n = holes.length;
 const sorted = new Array(n);
 for (let i = 0; i < n; i++) {
  const h = holes[i];
  const r = h.diameter * 0.5;
  sorted[i] = {s: h.s, openLength: openHoleLength(p, r), area: Math.PI * r * r, idx: i};
 }
 sorted.sort((a, b) => a.s - b.s);
 return sorted;
}

function responseSorted(p, L, n, sorted, opened, f, frontM) {
 const k = 2 * Math.PI * f / (p.speed * 1000);
 const fm = frontM || front(p, f);
 const boreArea = Math.PI * p.a * p.a;
 const invBore = 1 / boreArea;
 // Closed membrane imposes zero flow. Open whistle window imposes zero
 // pressure after its series correction. Multiply that pressure row by
 // i S so either row can use the same [i C, D] representation.
 let c = p.whistle ? fm[0] * boreArea : fm[2];
 let d = p.whistle ? -fm[1] * boreArea : fm[3];
 const closed = opened < sorted.length ? Math.tan(k * p.wall) : 0;
 let cursor = p.joint;

 for (let j = 0; j < sorted.length; j++) {
  const h = sorted[j];
  const segL = h.s - cursor;
  const sn = Math.sin(k * segL), cs = Math.cos(k * segL);
  const sb = sn * invBore, sc = sn * boreArea;
  const nc = c * cs + d * sc, nd = d * cs - c * sb;

  const isOpen = h.idx < opened;
  const t = isOpen ? Math.tan(k * h.openLength) : closed;
  const C = isOpen ? -h.area / (Math.abs(t) < 1e-12 ? 1e-12 : t) : h.area * t;

  c = nc + nd * C;
  d = nd;
  cursor = h.s;
 }

 if (p.whistle && p.termination === 'stopped') {
  const phase = k * (L - cursor);
  return c * Math.cos(phase) * invBore + d * Math.sin(phase);
 }
 const tailL = L - cursor + p.endCorrection * p.a + (p.whistle ? 0 : (n - 1) * p.bendCorrection);
 return d * Math.cos(k * tailL) - c * Math.sin(k * tailL) * invBore;
}

export function holeResponse(d, holes, opened, f) {
 return responseSorted(d.p, d.L, d.n, sortHoles(holes, d.p), opened, f, null);
}

// Bracketed Illinois (modified regula falsi) with bisection fallback.
function refineRoot(fn, a, b, va, vb) {
 let side = 0;
 for (let j = 0; j < 24; j++) {
  let m = vb !== va ? (a * vb - b * va) / (vb - va) : (a + b) * 0.5;
  if (!(m > a && m < b) || j % 4 === 3) m = (a + b) * 0.5;
  const vm = fn(m);
  if (Math.abs(vm) < 1e-13 || Math.abs(b - a) <= 1e-9 * Math.max(1, m)) return m;
  if (vm * va > 0) {
   a = m;
   va = vm;
   if (side === 1) vb *= 0.5;
   side = 1;
  } else {
   b = m;
   vb = vm;
   if (side === -1) va *= 0.5;
   side = -1;
  }
 }
 return (a + b) * 0.5;
}

// Root scans try the same frequency grid for many different hole positions.
// Keep those front matrices apart from the cache of one-off refinement points.
const scanGrids = new WeakMap();
function scanGrid(p, step) {
 let entry = scanGrids.get(p);
 if (entry?.step !== step) {
  entry = {step, matrices: []};
  scanGrids.set(p, entry);
 }

 return entry.matrices;
}

// All roots below the first chimney pole. For the playing register use the
// first positive root, not merely the nominal note assigned to a fingering.
export function holeModes(d, holes, opened, n = 8, hint = 0) {
 if (!holes.length) return d.modes.slice(0, n);
 const p = d.p, L = d.L, count = d.n;
 const sorted = sortHoles(holes, p);
 let maxDiam = p.holeDiameter;
 for (let i = 0; i < holes.length; i++) if (holes[i].diameter > maxDiam) maxDiam = holes[i].diameter;

 const step = d.frequency / 32;
 const cap = Math.min(d.frequency * (n * 6 + 8), p.speed * 1000 / (4 * openHoleLength(p, maxDiam * 0.5)) * 0.9);
 const evalAt = f => responseSorted(p, L, count, sorted, opened, f, null);
 const lo0 = step / 100;
 const grid = scanGrid(p, step);
 const vl0 = responseSorted(p, L, count, sorted, opened, lo0, grid[0] ??= front(p, lo0));

 // Fast bracketed search around a known nearby fundamental when only mode 1 is needed.
 if (n === 1 && hint > step && hint < cap) {
  const a = Math.max(lo0, hint * 0.92);
  const b = Math.min(cap, hint * 1.08);
  const va = evalAt(a);
  if (va * vl0 > 0) {
   const vb = evalAt(b);
   if (va * vb <= 0) {
    // Verify no double sign-change occurred below `a`.
    const c1 = evalAt(lo0 + (a - lo0) * 0.35);
    const c2 = evalAt(lo0 + (a - lo0) * 0.70);
    if (c1 * vl0 > 0 && c2 * vl0 > 0) return [refineRoot(evalAt, a, b, va, vb)];
   }
  }
 }

 const roots = [];
 let lo = lo0, vl = vl0;
 for (let j = 1, hi = step; hi < cap && roots.length < n; j++, hi += step) {
  const vh = responseSorted(p, L, count, sorted, opened, hi, grid[j] ??= front(p, hi));
  if (vh * vl <= 0) roots.push(refineRoot(evalAt, lo, hi, vl, vh));
  lo = hi;
  vl = vh;
 }
 return roots;
}

// Fast check: given that `f` is already a root of holeResponse, verify it is
// the FIRST positive root; if a lower root exists, return that lower root.
function fundamentalGivenRoot(d, sorted, opened, f) {
 const p = d.p, L = d.L, count = d.n;
 const step = d.frequency / 32;
 const evalAt = freq => responseSorted(p, L, count, sorted, opened, freq, null);
 const stop = f - step * 0.25;
 const grid = scanGrid(p, step);
 let lo = step / 100;
 let vl = responseSorted(p, L, count, sorted, opened, lo, grid[0] ??= front(p, lo));
 for (let j = 1, hi = step; hi < stop; j++, hi += step) {
  const vh = responseSorted(p, L, count, sorted, opened, hi, grid[j] ??= front(p, hi));
  if (vh * vl <= 0) return refineRoot(evalAt, lo, hi, vl, vh);
  lo = hi;
  vl = vh;
 }
 return f;
}

const angleDistance = (a, b) => Math.abs((a - b + 540) % 360 - 180);

// Test both the actual drill capsule and the entire approach ray of a finger.
// A hole in a central tube is allowed only if it genuinely faces the exterior.
export function holeAccess(d, line, angle, diameter) {
 const {p, cols} = d, ro = p.outer * 0.5, hr = diameter * 0.5;
 const rad = angle * (Math.PI / 180), ux = Math.cos(rad), uy = Math.sin(rad);
 const drillEnd = ro + hr + 2;
 const minDrillSq = (p.a + hr + 0.35) ** 2;
 const minFinger = Math.max(p.fingerClearance, hr + 0.75);
 const joinExtra = p.joinExtra || 0;
 const interleaved = d.drone?.layout === 'interleaved';
 const droneNeighborR = Math.max(ro, p.turnOuter, p.seatResolved * 0.5);
 let clearance = Infinity;

 for (let index = 0; index < (interleaved ? d.n : cols.length); index++) {
  const x = cols[index][0], y = cols[index][1];
  if (x === line.x && y === line.y) continue;
  const dx = x - line.x, dy = y - line.y, along = dx * ux + dy * uy;
  const drillT = along < 0 ? 0 : along > drillEnd ? drillEnd : along;
  const ddx = dx - drillT * ux, ddy = dy - drillT * uy;
  if (ddx * ddx + ddy * ddy < minDrillSq) return null;

  const fingerT = along > ro ? along : ro;
  const fdx = dx - fingerT * ux, fdy = dy - fingerT * uy;
  const neighborRadius = index >= d.n ? droneNeighborR : ro;
  const free = Math.sqrt(fdx * fdx + fdy * fdy) - neighborRadius - joinExtra;
  if (free < minFinger) return null;
  if (free < clearance) clearance = free;
 }

 const bundles = d.bundles;
 if (bundles && bundles.length) {
  for (let i = 0; i < bundles.length; i++) {
   if (interleaved && bundles[i].drone) continue;
   const free = rayHullDistance(bundles[i].hull, line.x, line.y, ux, uy, ro);
   if (free < minFinger) return null;
   if (free < clearance) clearance = free;
  }
 }

 if (interleaved) {
  const droneHulls = (bundles || []).filter(b => b.drone).map(b => b.hull);
  const free = droneFingerClearance(p, cols.slice(d.n), droneHulls, line, ux, uy);
  if (free < minFinger) return null;
  clearance = Math.min(clearance, free);
 }
 return {ux, uy, angle, clearance: Math.min(50, clearance)};
}

export function holeDirection(d, line, diameter, override = {}) {
 if (override.angle !== undefined) return holeAccess(d, line, override.angle, diameter);
 let cx = 0, cy = 0;
 for (let i = 0; i < d.cols.length; i++) {
  cx += d.cols[i][0];
  cy += d.cols[i][1];
 }
 cx /= d.cols.length;
 cy /= d.cols.length;

 const outward = (Math.atan2(line.y - cy, line.x - cx) * 180 / Math.PI + 360) % 360;
 const preferred = d.p.holeSide < 0 ? outward : d.p.holeSide;
 let best = null, score = Infinity;
 for (let i = 0; i < 72; i++) {
  const angle = (preferred + (i === 0 ? 0 : Math.ceil(i / 2) * 5 * (i % 2 ? 1 : -1)) + 360) % 360;
  if (best && angleDistance(angle, preferred) - 2.25 > score) break;
  const access = holeAccess(d, line, angle, diameter);
  if (!access) continue;
  const s = angleDistance(angle, preferred) - Math.min(access.clearance, 15) * 0.15;
  if (s < score) {
   best = access;
   score = s;
  }
 }
 return best;
}

// A raised exterior tube may carry a pin above shorter, unrelated folds.
// Extend the common safe band only when the drill and the finger approach
// remain below the swept envelope of every nearby foreign upper bend.
function holeHeightBounds(d, line, diameter, radial, requestedZ) {
 const p = d.p, margin = diameter * 0.5 + 2, ro = p.outer * 0.5, hr = diameter * 0.5;
 const low = Math.max(Math.min(line.z0, line.z1) + margin, d.n === 1 && !d.drone ? margin : d.bottom + 0.5 + margin);
 let local = Math.max(line.z0, line.z1) - margin;
 if (line.first || (d.n > 1 && p.seatResolved * 0.5 > ro)) local = Math.min(local, d.inlet - p.joint - margin);
 const common = Math.min(local, d.n === 1 ? d.inlet - margin : d.top - margin);
 if (!p.autoFitFolds || (requestedZ !== undefined && requestedZ <= common) || !radial || local <= common) {
  return [low, common];
 }

 let limit = local;
 const {ux, uy} = radial, R = p.R, reach = p.turnOuter, steps = 24, sampling = Math.PI * R / (2 * steps);
 const rDrill = reach - p.wall + hr + 0.35 + sampling;
 const rFinger = reach + Math.max(p.fingerClearance, hr + 0.75) + sampling;
 const drillMax = ro + hr + 2;

 for (let si = 0; si < d.segments.length; si++) {
  const turn = d.segments[si];
  if (turn.kind !== 'turn' || turn.sign < 0 || turn.z - reach > limit) continue;
  const d0x = turn.x - R * turn.ux - line.x, d0y = turn.y - R * turn.uy - line.y;
  const d1x = turn.x + R * turn.ux - line.x, d1y = turn.y + R * turn.uy - line.y;
  if (d0x * d0x + d0y * d0y < 1e-12 || d1x * d1x + d1y * d1y < 1e-12) continue;

  for (let i = 0; i <= steps; i++) {
   const t = Math.PI * i / steps;
   const ct = Math.cos(t), st = Math.sin(t);
   const dx = turn.x + R * ct * turn.ux - line.x;
   const dy = turn.y + R * ct * turn.uy - line.y;
   const z = turn.z + R * st;
   const along = dx * ux + dy * uy;

   const drill = along < 0 ? 0 : along > drillMax ? drillMax : along;
   const dd = Math.hypot(dx - drill * ux, dy - drill * uy);
   if (dd < rDrill) limit = Math.min(limit, z - Math.sqrt(rDrill * rDrill - dd * dd));

   const finger = along > ro ? along : ro;
   const df = Math.hypot(dx - finger * ux, dy - finger * uy);
   if (df < rFinger) limit = Math.min(limit, z - Math.sqrt(rFinger * rFinger - df * df));
  }
 }
 return [low, Math.max(common, limit)];
}

export function holeIntervals(d, diameter = d.p.holeDiameter, override = {}) {
 const p = d.p, margin = diameter * 0.5 + 2;
 let cursor = 0, column = 0;
 const out = [];

 for (let si = 0; si < d.segments.length; si++) {
  const line = d.segments[si];
  if (line.kind === 'turn') {
   cursor += Math.PI * p.R;
   continue;
  }
  column++;
  if (column > d.n) break;
  const col = column, cursor0 = cursor, length = Math.abs(line.z1 - line.z0), sign = Math.sign(line.z1 - line.z0);
  cursor += length;
  if (override.column !== undefined && override.column !== column) continue;
  const radial = holeDirection(d, line, diameter, override);
  if (!radial) continue;

  let [zLow, zHigh] = holeHeightBounds(d, line, diameter, radial, override.z);
  if (zHigh < zLow) continue;
  if (override.z !== undefined) {
   if (override.z < zLow - 1e-8 || override.z > zHigh + 1e-8) continue;
   zLow = zHigh = override.z;
  }

  let a = Math.max(0, Math.min((zLow - line.z0) / sign, (zHigh - line.z0) / sign));
  let b = Math.min(length, Math.max((zLow - line.z0) / sign, (zHigh - line.z0) / sign));
  a = Math.max(cursor0 + a, p.joint + margin);
  b = Math.min(cursor0 + b, d.L - margin);
  if (b >= a - 1e-8) {
   out.push({
    a,
    b: Math.max(a, b),
    column: col,
    zLow,
    zHigh,
    at: s => ({s, column: col, x: line.x, y: line.y, z: line.z0 + sign * (s - cursor0), diameter, ...radial})
   });
  }
 }
 return out;
}

export function holeMouth(d, h) {
 const r = d.p.outer * 0.5;
 return [h.x + r * h.ux, h.y + r * h.uy, h.z];
}

// Finger reach model adapted from Bass_Tube_Generator. Finger separation is
// scored in playing order. The middle pair gets the wider two-hand allowance.
const comfortableFingerStep = 30;
const comfortableHandGap = 55;
const minimumFingerStep = 18;
const fingerLimit = (count, index) => count >= 5 && index === Math.floor(count / 2) - 1
 ? comfortableHandGap : comfortableFingerStep;
const spacingPenalty = (distance, limit) => Math.max(0, distance - limit) ** 2 + 4 * Math.max(0, minimumFingerStep - distance) ** 2;
const mouthDistance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function handErgonomics(d, holes = d.holes) {
 const mouths = holes.map(h => holeMouth(d, h));
 let span = 0, penalty = 0;
 const steps = [];
 for (let i = 0; i < mouths.length; i++) {
  for (let j = i + 1; j < mouths.length; j++) {
   const distance = mouthDistance(mouths[i], mouths[j]);
   span = Math.max(span, distance);
   if (j === i + 1) {
    const limit = fingerLimit(mouths.length, i);
    steps.push({distance, min: minimumFingerStep, limit});
    penalty += spacingPenalty(distance, limit);
   }
  }
 }
 return {span, steps, penalty: penalty + 2 * Math.max(0, span - d.p.handSpan) ** 2};
}

export function holeSeparated(d, holes, h) {
 const r = d.p.outer * 0.5;
 const ax = h.x + r * h.ux, ay = h.y + r * h.uy, az = h.z;
 const minClear = d.p.fingerClearance * 2;
 for (let i = 0; i < holes.length; i++) {
  const q = holes[i];
  const dx = ax - (q.x + r * q.ux), dy = ay - (q.y + r * q.uy), dz = az - q.z;
  const minDist = Math.max(minClear, (h.diameter + q.diameter) * 0.5 + 2);
  if (dx * dx + dy * dy + dz * dz < minDist * minDist) return false;
 }
 return true;
}

// Rotate only the radial direction at a fixed acoustic and physical location.
export function holeAngleAt(d, index, angle) {
 const h = d.holes[index];
 if (!h || !Number.isFinite(angle) || angle < 0 || angle >= 360) return null;
 const space = holeIntervals(d, h.diameter, {column: h.column, z: h.z, angle})[0];
 if (!space) return null;
 const next = {...h, ...space.at(h.s), s: h.s, z: h.z};
 return holeSeparated(d, d.holes.filter((_, i) => i !== index), next) ? next : null;
}

export function appendHandSpanWarning(warnings, handSpan, limit, advice = false) {
 if (handSpan <= limit + 1) return -1;
 const span = formatNumber(handSpan, {minimumFractionDigits: 1, maximumFractionDigits: 1});
 const message = t("The tone hole span of {span} mm exceeds the target of {limit} mm.", {span, limit: formatNumber(limit)});
 warnings.push(advice ? `${message} ${t("Try a different side, automatic hole diameters, or different bend heights.")}` : message);
 return warnings.length - 1;
}

export class HolePlacementError extends Error {
 constructor(index, note, closestCents, manual) {
  const detuned = Number.isFinite(closestCents);
  const reason = detuned
   ? t("The closest tested position is {cents} cents off.", {cents: formatNumber(closestCents, {minimumFractionDigits: 1, maximumFractionDigits: 1})})
   : t("No straight section provides both clearance and finger access.");
  const help = manual ? t("Check the specified tube number, height, angle, and diameter.") : '';
  super([t("Could not safely place tone hole {index} ({note}). {reason}", {index, note, reason}), help].filter(Boolean).join(" "));
  this.hole = {index, note, closestCents: detuned ? closestCents : null, reason: detuned ? 'detuned' : 'no-placement'};
 }
}

export function planHoles(d, {fullModes = true, wideDiameters = false, fitHand = false, trialDiameters} = {}) {
 const p = d.p;
 if (!p.holeCount) return {holes: [], fingerings: []};
 if (p.holeDiameter >= 2 * p.a) throw Error(t("The tone hole diameter must be smaller than the bore diameter."));

 const holes = [];
 const hasManual = p.holeOverrides.slice(0, p.holeCount).some(o => Object.keys(o).length);
 const baseFreq = noteFrequency(d.note, p.a4);
 const targets = [baseFreq, ...holeSteps(p).map(s => baseFreq * 2 ** (s / 12))];
 const warnings = [];
 const [minD, maxDiameter] = limits.holeDiameter;
 const maxD = Math.min(maxDiameter, 2 * p.a - 0.2);
 if (maxD < minD) throw Error(t("The bore is too narrow for a tone hole."));

 for (let i = 1; i < targets.length; i++) {
  const f = targets[i], override = p.holeOverrides[i - 1] || {}, manual = Object.keys(override).length > 0;
  const base = override.diameter ?? Math.min(trialDiameters?.[i - 1] ?? p.holeDiameter, maxD);
  if (base > maxD) throw Error(t("The diameter of tone hole {index} must be smaller than the bore diameter.", {index: i}));

  let diameters = [base];
  if (override.diameter === undefined && !trialDiameters) {
   if (override.z !== undefined || (wideDiameters && p.autoHoleDiameter)) {
    const step = override.z !== undefined ? 0.25 : 0.5;
    diameters = [...new Set([base, ...Array.from({length: Math.floor((maxD - minD) / step) + 1},
     (_, k) => minD + k * step), maxD])];
   } else if (p.autoHoleDiameter) {
    diameters = [...new Set([base, ...[-3, -2, -1, 1, 2, 3].map(v => Math.max(minD, Math.min(maxD, base + v)))])];
   }
  }

  const frontF = front(p, f);
  const existingSorted = sortHoles(holes, p);
  let best = null, bestScore = Infinity, bestError = Infinity, closestCents = Infinity;

  const scoreCandidate = (h, predicted, diameter) => {
   const cents = Math.abs(1200 * Math.log2(predicted / f));
   closestCents = Math.min(closestCents, cents);
   const r = p.outer * 0.5;
   const mx = h.x + r * h.ux, my = h.y + r * h.uy, mz = h.z;
   let spread = Infinity, span = 0;
   for (let j = 0; j < holes.length; j++) {
    const q = holes[j];
    const dist = Math.hypot(mx - (q.x + r * q.ux), my - (q.y + r * q.uy), mz - q.z);
    if (dist < spread) spread = dist;
    if (dist > span) span = dist;
   }
   if (!holes.length) spread = 0;
   const side = p.holeSide < 0 ? 0 : angleDistance(h.angle, p.holeSide) * 0.08;
   const step = holes.length ? mouthDistance([mx,my,mz], holeMouth(d, holes.at(-1))) : 0;
   const handPenalty = fitHand && holes.length ? 0.035 * spacingPenalty(step, fingerLimit(p.holeCount, holes.length - 1)) : 0;
   const score = cents + (cents > 45 ? 1000 : 0) + side + handPenalty + Math.max(0, spread - 35) * 0.015
    + Math.max(0, span - p.handSpan) * 0.18 + Math.abs(diameter - base) * 0.08;
   if (score < bestScore) {
    best = h;
    bestScore = score;
    bestError = cents;
   }
  };

  for (const diameter of diameters) {
   const spaces = holeIntervals(d, diameter, override);
   // Opening holes in a stopped pipe can raise pitch while moving away
   // from the window. Keep distance ordering for the other instruments.
   const stopped = p.whistle && p.termination === 'stopped';
   const maxS = !stopped && holes.length && !manual && !holes.some(h => h.manual)
    ? holes.at(-1).s - Math.max(4, (holes.at(-1).diameter + diameter) * 0.5 + 2)
    : d.L;
   const hr = diameter * 0.5, hArea = Math.PI * hr * hr;
   const probe = {s: 0, openLength: openHoleLength(p, hr), area: hArea, idx: holes.length};
   const out = new Array(existingSorted.length + 1);

   const withProbeSorted = s => {
    probe.s = s;
    let inserted = false, k = 0;
    for (let j = 0; j < existingSorted.length; j++) {
     if (!inserted && s < existingSorted[j].s) {
      out[k++] = probe;
      inserted = true;
     }
     out[k++] = existingSorted[j];
    }
    if (!inserted) out[k] = probe;
    return out;
   };

   for (const space of spaces) {
    const a = space.a, b = Math.min(space.b, maxS);
    if (b < a - 1e-8) continue;
    const value = s => responseSorted(p, d.L, d.n, withProbeSorted(s), i, f, frontF);
    let lo = a, vl = value(a);
    const rootCandidates = [];
    const fallbackCandidates = b === a ? [a] : [a, b];

    for (let hi = Math.min(b, a + 5); hi > lo; hi = Math.min(b, hi + 5)) {
     const vh = value(hi);
     if (vl * vh <= 0) rootCandidates.push(refineRoot(value, lo, hi, vl, vh));
     if (hi < b) fallbackCandidates.push(hi);
     lo = hi;
     vl = vh;
    }

    let acceptedRoot = false;
    for (let rc = 0; rc < rootCandidates.length; rc++) {
     const s = rootCandidates[rc], h = space.at(s);
     if (!holeSeparated(d, holes, h)) continue;
     const predicted = fundamentalGivenRoot(d, withProbeSorted(s), i, f);
     if (!predicted) continue;
     scoreCandidate(h, predicted, diameter);
     if (Math.abs(1200 * Math.log2(predicted / f)) < 5) acceptedRoot = true;
    }

    // Evaluate fallback points only if no valid root succeeded here or no close solution exists yet.
    if (!acceptedRoot || bestError > 15) {
     for (let fc = 0; fc < fallbackCandidates.length; fc++) {
      const s = fallbackCandidates[fc], h = space.at(s);
      if (!holeSeparated(d, holes, h)) continue;
      const predicted = holeModes(d, [...holes, h], i, 1, f)[0];
      if (!predicted) continue;
      scoreCandidate(h, predicted, diameter);
     }
    }
   }
  }

  if (!best || (!hasManual && bestError > 45)) {
   throw new HolePlacementError(i, noteName(f, p.a4).note, closestCents, manual);
  }

  // Refine diameter after the coarse search when the height is locked.
  if (override.z !== undefined && override.diameter === undefined) {
   const center = best.diameter;
   for (let j = -5; j <= 5; j++) {
    const diameter = Math.round((center + j * 0.05) * 100) / 100;
    if (diameter < minD || diameter > maxD) continue;
    const space = holeIntervals(d, diameter, {...override, column: best.column, angle: best.angle})[0];
    if (!space) continue;
    const h = space.at(space.a);
     if (!holeSeparated(d, holes, h)) continue;
    const predicted = holeModes(d, [...holes, h], i, 1, f)[0];
    if (!predicted) continue;
    const cents = Math.abs(1200 * Math.log2(predicted / f));
    if (cents < bestError) {
     best = h;
     bestError = cents;
    }
   }
  }
  holes.push({...best, target: f, manual});
 }

 const fingerings = targets.map((f, i) => {
  const modes = holeModes(d, holes, i, fullModes ? 8 : 1, f), frequency = modes[0];
  if (!frequency) throw Error(t("No resonance was found for this fingering."));
  return {open: i, note: noteName(f, p.a4).note, target: f, frequency, cents: 1200 * Math.log2(frequency / f), modes};
 });
 const mistuned = fingerings.some((f, i) => i > 0 && (Math.abs(f.cents) > 45 || f.frequency <= fingerings[i - 1].frequency));
 if (mistuned) {
  if (!hasManual) {
   throw Error(t("With all tone holes accounted for, the tuning error exceeds 45 cents or the notes are out of order. Change the diameter or note selection."));
  }
  warnings.push(t("With manual placement, the tuning error exceeds 45 cents or the notes are out of order. Check the fingerings and tone hole diameter."));
 }
 const {span:handSpan} = handErgonomics(d, holes);
 const handSpanWarningIndex = appendHandSpanWarning(warnings, handSpan, p.handSpan, true);
 return {holes, fingerings, holeWarnings: warnings, handSpanWarningIndex, handSpan};
}

// Fit shared upper folds, rather than independent line lengths: each U-turn
// owns the heights of both adjacent lines and design owns total path length.
// A pin fixes the physical location; the solver changes the acoustic distance
// to it. This bounded search never changes note, diameter, pitch or tube count.
export function fitFoldOffsets(initial, makeGeometry, {reference: provided, verify = true} = {}) {
 const p = initial.p, overrides = p.holeOverrides.slice(0, p.holeCount);
 let reference = provided || [];
 if (!provided) try { reference = planHoles({...initial, p: {...p, holeOverrides: []}}).holes; } catch {}

 const pins = overrides.flatMap((o, i) => o.column && o.z !== undefined
  ? [{...o, i, targetS: reference[i]?.s ?? initial.L * 2 ** (-holeSteps(p)[i] / 12), diameter: o.diameter ?? reference[i]?.diameter ?? p.holeDiameter}]
  : []);
 if (!pins.length) return initial;

 const base = initial.foldOffsets;
 const radialCache = new Map();
 const getRadial = (d, seg, pin) => {
  const key = `${pin.column}|${pin.angle ?? 'a'}|${pin.diameter}`;
  if (!radialCache.has(key)) radialCache.set(key, holeDirection(d, seg, pin.diameter, pin));
  return radialCache.get(key);
 };

 function score(d) {
  if (!d) return Infinity;
  let result = 0, cursor = 0, column = 0;
  for (let si = 0; si < d.segments.length; si++) {
   const seg = d.segments[si];
   if (seg.kind === 'turn') {
    cursor += Math.PI * p.R;
    continue;
   }
   column++;
   const len = Math.abs(seg.z1 - seg.z0), sign = Math.sign(seg.z1 - seg.z0);
   for (let pi = 0; pi < pins.length; pi++) {
    const pin = pins[pi];
    if (pin.column !== column) continue;
    const s = cursor + sign * (pin.z - seg.z0), margin = pin.diameter * 0.5 + 2;
    const radial = pin.z > d.top - margin ? getRadial(d, seg, pin) : null;
    const [low, high] = holeHeightBounds(d, seg, pin.diameter, radial, pin.z);
    const violation = Math.max(0, low - pin.z, pin.z - high, p.joint + margin - s, s - (d.L - margin));
    result += (s - pin.targetS) ** 2 + 1e4 * violation ** 2;
   }
   cursor += len;
  }
  if (pins.some(q => q.column > d.n)) return Infinity;
  let reg = 0;
  for (let i = 0; i < d.foldOffsets.length; i++) {
   const diff = d.foldOffsets[i] - base[i];
   reg += diff * diff;
  }
  return result + 0.002 * reg;
 }

 let best = initial, bestScore = score(initial);
 for (const step of [64, 32, 16, 8, 4, 2, 1, 0.5, 0.25, 0.125]) {
  for (let pass = 0; pass < 4; pass++) {
   let improved = false;
   for (let i = 0; i < base.length; i++) {
    for (const dir of [-1, 1]) {
     const offsets = best.foldOffsets.slice();
     offsets[i] = Math.max(-foldOffsetLimit, Math.min(foldOffsetLimit, offsets[i] + dir * step));
     if (offsets[i] === best.foldOffsets[i]) continue;
     const d = makeGeometry(offsets), s = score(d);
     if (s + 1e-8 < bestScore) {
      best = d;
      bestScore = s;
      improved = true;
     }
    }
   }
   if (!improved) break;
  }
 }
 if (!verify) return best;

 // Verify physical accessibility and actual acoustic roots before accepting.
 // If the fitted geometry cannot place the holes, retain a viable original.
 const evaluate = d => {
  try {
   const res = planHoles({...d, note: initial.note, frequency: initial.frequency, modes: initial.modes});
   return Math.max(...res.fingerings.map(f => Math.abs(f.cents)));
  } catch {
   return Infinity;
  }
 };
 const originalError = evaluate(initial), fittedError = evaluate(best);
 return fittedError <= Math.max(5, originalError) ? best : initial;
}

// Tune the complete fingering set, not just the acoustic distance of one pin.
// A user pin owns its column, Z and angle. Only unpinned dimensions and
// shared upper-fold heights may change. The final score uses actual roots.
export function refineFingerings(initial, result, makeGeometry, {
 fitFolds = initial.p.autoFitFolds,
 fitHand = false,
 fullModes = true,
 tolerance = 0.35,
 steps = [8, 4, 2, 1, 0.5, 0.25, 0.1, 0.05],
 passes = 2
} = {}) {
 const p = initial.p;
 if (!result.holes.length) return {geometry: initial, result};

 const pins = p.holeOverrides, targets = result.fingerings.map(f => f.target), original = result.holes;
 const [minD, maxDiameter] = limits.holeDiameter;
 const baseOffsets = initial.foldOffsets.slice(), maxD = Math.min(maxDiameter, 2 * p.a - 0.2);
 const state = {offsets: baseOffsets.slice(), holes: original.map(h => ({...h}))};

 // Columns, bundle hulls and neighboring tubes stay constant during refinement;
 // cache holeAccess by (column, angle, diameter) instead of recomputing per move.
 const accessCache = new Map();
 const cachedAccess = (geometry, line, col, angle, diameter) => {
  const key = `${col}|${angle}|${diameter}`;
  if (accessCache.has(key)) return accessCache.get(key);
  const val = holeAccess(geometry, line, angle, diameter);
  accessCache.set(key, val);
  return val;
 };

 const piR = Math.PI * p.R;
 let freqHints = result.fingerings.map(f => f.frequency || f.target);
 let best;

 function evaluate(st, geometry = makeGeometry(st.offsets)) {
  if (!geometry) return null;
  geometry.note = initial.note;
  geometry.frequency = initial.frequency;
  geometry.modes = initial.modes;

  // Compute cumulative acoustic distance cursor for each straight column once.
  const nCols = geometry.n;
  const colCursor = new Float64Array(nCols);
  let cursor = 0;
  for (let c = 0; c < nCols; c++) {
   const seg = geometry.segments[c * 2];
   colCursor[c] = cursor;
   cursor += Math.abs(seg.z1 - seg.z0) + (c < nCols - 1 ? piR : 0);
  }

  const holes = [];
  for (let i = 0; i < st.holes.length; i++) {
   const h = st.holes[i], pin = pins[i] || {};
   const colIdx = h.column - 1;
   if (colIdx < 0 || colIdx >= nCols) return null;
   const line = geometry.segments[colIdx * 2];
   const radial = cachedAccess(geometry, line, h.column, h.angle, h.diameter);
   if (!radial) return null;

   const margin = h.diameter * 0.5 + 2;
   const [zLow, zHigh] = holeHeightBounds(geometry, line, h.diameter, radial, pin.z);
   if (zHigh < zLow) return null;

   const z = pin.z === undefined ? Math.max(zLow, Math.min(zHigh, h.z)) : h.z;
   if (z < zLow - 1e-8 || z > zHigh + 1e-8) return null;

   const sign = Math.sign(line.z1 - line.z0);
   const s = colCursor[colIdx] + (z - line.z0) / sign;
   if (s < p.joint + margin - 1e-8 || s > geometry.L - margin + 1e-8) return null;

   const zExact = line.z0 + sign * (s - colCursor[colIdx]);
   const q = {s, column: h.column, x: line.x, y: line.y, z: zExact, diameter: h.diameter, ...radial, target: targets[i + 1], manual: original[i].manual};
   if (!holeSeparated(geometry, holes, q)) return null;
   holes.push(q);
  }

  // Angles and compensated fold moves can leave every acoustic distance
  // unchanged. Reuse those roots so solver round-off cannot break the tie.
  const unchangedAcoustics = fitHand && best && holes.every((h, i) =>
   Math.abs(h.s - best.holes[i].s) <= 1e-8 && h.diameter === best.holes[i].diameter);
  const frequencies = unchangedAcoustics ? best.frequencies : new Array(targets.length);
  if (!unchangedAcoustics) {
   for (let i = 0; i < targets.length; i++) {
    const f = holeModes(geometry, holes, i, 1, freqHints[i])[0];
    if (!f || (i > 0 && f <= frequencies[i - 1])) return null;
    frequencies[i] = f;
   }
  }

  let sumSq = 0, max = 0;
  for (let i = 0; i < targets.length; i++) {
   const c = 1200 * Math.log2(frequencies[i] / targets[i]);
   if (fitHand && i === 0 && p.mode === 'length') continue;
   sumSq += c * c;
   const ac = Math.abs(c);
   if (ac > max) max = ac;
  }
  const hand = fitHand ? handErgonomics(geometry, holes) : null;
  const sidePenalty = fitHand && p.holeSide >= 0
   ? holes.reduce((sum, h) => sum + angleDistance(h.angle, p.holeSide) * 0.01, 0) : 0;
  const score = fitHand && max <= tuningTolerance
   ? hand.penalty + sumSq * 0.05 + sidePenalty
   : sumSq + max * max * 0.4;
  return {geometry, holes, frequencies, max, score};
 }

 best = evaluate(state);
 if (!best) return {geometry: initial, result};
 freqHints = best.frequencies;

 // Keep the search finite and deterministic. Prefer not moving an already
 // placed hole unless its Z is not pinned. No automatic changes to count,
 // target notes, pitch, wall, or any explicitly locked diameter.
 for (const step of steps) {
  if (!fitHand && best.max < tolerance) break;
  for (let pass = 0; pass < passes; pass++) {
   let improved = false;
   const accept = e => {
    if (!e) return false;
    const scoreMargin = fitHand ? 1e-7 * Math.max(1, best.score) : 1e-8;
    const better = fitHand && (e.max <= tuningTolerance) !== (best.max <= tuningTolerance)
     ? e.max <= tuningTolerance : e.score + scoreMargin < best.score;
    if (!better) return false;
    best = e;
    freqHints = e.frequencies;
    improved = true;
    return true;
   };
   const tryMove = (object, key, delta, lo, hi) => {
    const prev = object[key], next = Math.max(lo, Math.min(hi, prev + delta));
    if (next === prev) return;
    object[key] = next;
    if (!accept(evaluate(state))) object[key] = prev;
   };
   for (let i = 0; i < state.holes.length; i++) {
    for (const dir of [-1, 1]) {
     const h = state.holes[i], pin = pins[i] || {};
     if (pin.diameter === undefined && (p.autoHoleDiameter || pin.z !== undefined)) {
      tryMove(h, 'diameter', dir * step * 0.25, minD, maxD);
     }
     if (pin.z === undefined) tryMove(h, 'z', dir * step, 0, p.height - p.headReserve);
     if (fitHand && pin.angle === undefined) {
      const prev = h.angle;
      h.angle = (h.angle + dir * 4 * step + 360) % 360;
      if (!accept(evaluate(state))) h.angle = prev;
     }
    }
   }
   if (fitFolds) {
    for (let i = 0; i < state.offsets.length; i++) {
     for (const dir of [-1, 1]) {
      if (!fitHand) {
       tryMove(state.offsets, i, dir * step, -foldOffsetLimit, foldOffsetLimit);
       continue;
      }
      const offsets = state.offsets.slice();
      offsets[i] = Math.max(-foldOffsetLimit, Math.min(foldOffsetLimit, offsets[i] + dir * step));
      const geometry = makeGeometry(offsets);
      if (!geometry) continue;
      // Move all free holes with the fold before rechecking their resonances.
      // Keeping their path distances is a pitch-preserving starting point.
      let cursor = 0;
      const starts = geometry.segments.slice(0, 2 * geometry.n - 1).flatMap(seg => {
       const start = cursor;
       cursor += seg.kind === 'turn' ? piR : Math.abs(seg.z1 - seg.z0);
       return seg.kind === 'line' ? [start] : [];
      });
      const holes = state.holes.map((h, j) => {
       if (pins[j]?.z !== undefined) return h;
       const c = h.column - 1, line = geometry.segments[c * 2];
       return {...h, z: line.z0 + Math.sign(line.z1 - line.z0) * (best.holes[j].s - starts[c])};
      });
      if (accept(evaluate({offsets, holes}, geometry))) {
       state.offsets = offsets;
       state.holes = holes;
      }
     }
    }
   }
   if (!improved) break;
  }
 }

 const previousMax = Math.max(...result.fingerings.slice(fitHand && p.mode === 'length' ? 1 : 0).map(f => Math.abs(f.cents)));
 if (best.max > Math.max(fitHand ? tuningTolerance : 0, previousMax + 1e-6)) return {geometry: initial, result};

 const {geometry, holes} = best;
 const fingerings = targets.map((f, i) => {
  const modes = fullModes ? holeModes(geometry, holes, i) : [best.frequencies[i]];
  const frequency = modes[0];
  return {open: i, note: noteName(f, p.a4).note, target: f, frequency, cents: 1200 * Math.log2(frequency / f), modes};
 });
 const {span:handSpan} = handErgonomics(geometry, holes);
 const holeWarnings = [];
 if (best.max > 5) {
  holeWarnings.push(t("The maximum tuning error is {cents} cents, above the 5-cent tolerance. Unlock the hole position or diameter.", {cents: formatNumber(best.max, {minimumFractionDigits: 2, maximumFractionDigits: 2})}));
 }
 const handSpanWarningIndex = appendHandSpanWarning(holeWarnings, handSpan, p.handSpan);
 return {geometry, result: {holes, fingerings, holeWarnings, handSpanWarningIndex, handSpan}};
}

export const tuningTolerance = 5;
export function tuningError(d) {
 return Math.max(0, ...(d.fingerings || []).slice(d.p?.mode === 'length' ? 1 : 0).map(f => Math.abs(f.cents)));
}
// Pins follow their note intervals, not a mutable row number.
export function remapNotePins(before, after, pins) {
 return after.map(step => ({...pins[before.indexOf(step)]}));
}
