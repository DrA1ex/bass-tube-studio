import {t} from './i18n.js';
import {defaults, design, limits} from './design.js';
import {holeIntervals, holeSeparated} from './holes.js';
import {analyzePhysicalImpedance} from './physical-audio.js';
import {readPhysicalCalibration} from './physical-calibration.js';
import {readApplicableAcousticReturns} from './acoustic-returns.js';

const cents = (frequency, target) => 1200 * Math.log2(frequency / target);
const rms = values => Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / Math.max(1, values.length));
const finitePitch = value => Number.isFinite(value) && value > 0;
const same = (a, b, tolerance = 1e-5) => Math.abs(a - b) <= tolerance;

function rawParams(d) {
 const params = Object.fromEntries(Object.keys(defaults).map(key => [key, structuredClone(d.p[key] ?? defaults[key])]));
 for (const key of ['acousticReturns', 'instrumentResume', 'whistleResume']) {
  if (d.p[key]) params[key] = structuredClone(d.p[key]);
 }
 return params;
}

function soundingPitches(d, audio) {
 const pitches = [];
 for (let open = 0; open < d.fingerings.length; open++) {
  const nominal = d.fingerings[open].modes[0];
  const analysis = analyzePhysicalImpedance(d, [nominal], {
   fingering: open,
   calibration: audio?.calibration,
   lossScale: audio?.lossScale,
   points: 2
  });
  pitches[open] = analysis.soundingFrequency;
  if (!finitePitch(pitches[open])) return null;
 }
 return pitches;
}

function physicallyValid(d, holes, index, z, diameter) {
 const original = holes[index];
 const line = d.segments[(original.column - 1) * 2];
 if (!line || line.kind !== 'line') return null;
 const spaces = holeIntervals(d, diameter, {column: original.column, angle: original.angle});
 const space = spaces.find(item => z >= item.zLow - 1e-8 && z <= item.zHigh + 1e-8);
 if (!space) return null;
 let cursor = 0;
 for (let i = 0; i < (original.column - 1) * 2; i++) {
  const segment = d.segments[i];
  cursor += segment.kind === 'turn' ? Math.PI * d.p.R : Math.abs(segment.z1 - segment.z0);
 }
 const s = cursor + (z - line.z0) / Math.sign(line.z1 - line.z0);
 if (s < space.a - 1e-8 || s > space.b + 1e-8) return null;
 const next = {...original, ...space.at(s), z, s, diameter};
 if (!(d.p.whistle && d.p.termination === 'stopped')) {
  if (index > 0 && holes[index - 1].s <= next.s + 0.1) return null;
  if (index + 1 < holes.length && next.s <= holes[index + 1].s + 0.1) return null;
 }
 if (!holeSeparated(d, holes.filter((_, i) => i !== index), next)) return null;
 return next;
}

function roundtrip(original, holes) {
 const params = rawParams(original);
 // Freeze any offsets already resolved by the 2D placement solver. Complete
 // hole pins otherwise bypass autoFitFolds and could silently reshape the body.
 if (!params.symmetric) {
  params.foldOffsets = structuredClone(original.foldOffsets || params.foldOffsets);
  params.autoFitFolds = false;
 }
 params.placementResolved = true;
 params.resolvedCount = original.n;
 params.holeOverrides = holes.map(h => ({column: h.column, z: h.z, angle: h.angle, diameter: h.diameter}));
 let candidate;
 try { candidate = design(params); } catch { return null; }
 if (candidate.n !== original.n || candidate.holes.length !== holes.length
  || !same(candidate.L, original.L, 1e-4)
  || candidate.cols.length !== original.cols.length
  || candidate.cols.some((col, i) => !same(col[0], original.cols[i][0]) || !same(col[1], original.cols[i][1]))) return null;
 for (let i = 0; i < holes.length; i++) {
  const a = candidate.holes[i], b = holes[i];
  if (a.column !== b.column || !same(a.z, b.z, 1e-4) || !same(a.s, b.s, 1e-4)
   || !same(a.angle, b.angle, 1e-4) || !same(a.diameter, b.diameter, 1e-4)) return null;
 }
 return {params, design: candidate};
}

// Refine only the already designed toneholes against the calibrated 1D TMM.
// A measured note is carried forward by the simulated before/after pitch ratio;
// this is a local sensitivity estimate, not a substitute for remeasurement.
export function refinePhysicalHoles(d, audio = {}, {
 relative = true, measuredHz = null, maxMoveMm = Infinity,
 maxDiameterChangeMm = Infinity, diameterToleranceMm = 0
} = {}) {
 if (!d?.p || !Array.isArray(d.holes) || !Array.isArray(d.fingerings)) throw Error(t("No calculated model with fingerings is available."));
 if (typeof maxMoveMm !== 'number' || !(maxMoveMm > 0) || Number.isNaN(maxMoveMm)) throw Error(t("The movement limit must be positive."));
 if (typeof maxDiameterChangeMm !== 'number' || !(maxDiameterChangeMm > 0) || Number.isNaN(maxDiameterChangeMm)) throw Error(t("The limit on diameter changes must be positive."));
 if (!Number.isFinite(diameterToleranceMm) || diameterToleranceMm < 0) throw Error(t("The diameter tolerance must be nonnegative."));
 const limitations = [d.p.whistle
  ? t("The prediction uses passive resonances from a one-dimensional model. Check the tuning by playing the printed instrument.")
  : t("The prediction uses one-dimensional transfer matrices and the selected membrane calibration. Measure the printed instrument to check its tuning.")];
 const measured = Array.isArray(measuredHz) ? measuredHz : null;
 const count = Math.max(1, d.fingerings.length);
 if (measured && measured.length !== count) throw Error(t("Measurements must cover the all-closed note and every fingering."));
 if (measured && measured.some(value => value != null && !finitePitch(value))) throw Error(t("Measured frequencies must be positive."));

 if (!d.holes.length) {
  const simulated = analyzePhysicalImpedance(d, [d.modes[0]], {
   fingering: 0, calibration: audio?.calibration, lossScale: audio?.lossScale, points: 2
  }).soundingFrequency;
  const before = measured && finitePitch(measured[0]) ? measured[0] : simulated;
  const target = relative ? before : d.frequency;
  const error = cents(before, target);
  limitations.push(t("There are no tone holes to adjust."));
  return {
   params: rawParams(d), design: d,
   rows: [{open: 0, target, before, after: before, beforeCents: error, afterCents: error,
    ...(diameterToleranceMm > 0 ? {toleranceCents: null} : {})}],
   improved: false, beforeError: Math.abs(error), afterError: Math.abs(error),
   beforeMax: Math.abs(error), afterMax: Math.abs(error), limitations
  };
 }

 const baseline = soundingPitches(d, audio);
 if (!baseline) throw Error(t("Could not calculate the physical tuning."));
 const checkReturns = Boolean(!d.p.whistle && d.p.acousticReturns && readPhysicalCalibration(audio?.calibration).bend3d);
 const usesCad = checkReturns && Boolean(readApplicableAcousticReturns(d));
 // Keep every trial on the same return model as the baseline, including
 // tolerance samples that would otherwise introduce a discontinuity.
 const sameReturns = candidate => !checkReturns || Boolean(readApplicableAcousticReturns(candidate)) === usesCad;
 const measuredClosed = measured && finitePitch(measured[0]) ? measured[0] : null;
 if (measured && !measuredClosed) limitations.push(t("The all-closed note was not measured, so relative targets use its calculated frequency."));
 if (measured?.some(value => value == null)) limitations.push(t("Missing measurements use the calculated pitches, adjusted by the all-closed note."));
 const anchor = measuredClosed || baseline[0];
 const scale = measuredClosed ? measuredClosed / baseline[0] : 1;
 const before = baseline.map((frequency, i) => measured && finitePitch(measured[i]) ? measured[i] : frequency * scale);
 const targets = d.fingerings.map(f => relative
  ? anchor * f.target / d.fingerings[0].target
  : f.target);
 const predict = sim => sim.map((frequency, i) => before[i] * frequency / baseline[i]);
 const errors = predicted => predicted.map((frequency, i) => cents(frequency, targets[i]));
 const beforeCents = errors(before);
 const beforeError = rms(beforeCents);
 const beforeMax = Math.max(...beforeCents.map(Math.abs));
 const originalHoles = d.holes.map(h => ({...h}));
 const maxDiameter = Math.min(limits.holeDiameter[1], 2 * d.p.a - 0.2);
 const penalty = holes => holes.reduce((sum, hole, i) => {
  const origin = originalHoles[i];
  return sum + 3 * ((hole.z - origin.z) / 10) ** 2 + 3 * ((hole.diameter - origin.diameter) / 1) ** 2;
 }, 0);
 const objective = (sim, holes) => {
  const e = errors(predict(sim));
  const max = Math.max(...e.map(Math.abs));
  return e.reduce((sum, value) => sum + value * value, 0) + 0.35 * max * max + penalty(holes);
 };

 let best = {holes: originalHoles, sim: baseline, score: objective(baseline, originalHoles)};
 const history = [best];
 if (originalHoles.length) {
  for (const [zStep, diameterStep] of [[12, 1.5], [6, 0.75], [3, 0.35], [1.5, 0.15], [0.6, 0.07]]) {
   for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (let index = 0; index < originalHoles.length; index++) {
     for (const [dz, dd] of [[-zStep, 0], [zStep, 0], [0, -diameterStep], [0, diameterStep]]) {
      const current = best.holes[index];
      const originDiameter = originalHoles[index].diameter;
      const diameter = Math.max(originDiameter - maxDiameterChangeMm,
       Math.min(originDiameter + maxDiameterChangeMm,
        Math.max(limits.holeDiameter[0], Math.min(maxDiameter,
         Math.round((current.diameter + dd) * 100) / 100))));
      const originZ = originalHoles[index].z;
      const z = Math.max(originZ - maxMoveMm, Math.min(originZ + maxMoveMm,
       Math.round((current.z + dz) * 100) / 100));
      if (same(diameter, current.diameter) && same(z, current.z)) continue;
      const hole = physicallyValid(d, best.holes, index, z, diameter);
      if (!hole) continue;
      const holes = best.holes.slice();
      holes[index] = hole;
      const candidate = {...d, holes};
      if (!sameReturns(candidate)) continue;
      // Closed holes remain acoustic shunts, so every changed hole can shift
      // every fingering, including the nominally closed note.
      const sim = soundingPitches(candidate, audio);
      if (!sim || sim.some((frequency, i) => i > 0 && frequency <= sim[i - 1])) continue;
      const score = objective(sim, holes);
      if (score + 1e-5 < best.score) {
       best = {holes, sim, score};
       history.push(best);
       changed = true;
      }
     }
    }
    if (!changed) break;
   }
  }
 }

 let accepted = null;
 for (let i = history.length - 1; i > 0; i--) {
  const built = roundtrip(d, history[i].holes);
  if (!built || !sameReturns(built.design)) continue;
  if (built.design.holes.some((hole, index) =>
   Math.abs(hole.z - originalHoles[index].z) > maxMoveMm + 1e-8
   || Math.abs(hole.diameter - originalHoles[index].diameter) > maxDiameterChangeMm + 1e-8)) continue;
  const simulated = soundingPitches(built.design, audio);
  if (!simulated) continue;
  const after = predict(simulated), afterCents = errors(after);
  const afterError = rms(afterCents), afterMax = Math.max(...afterCents.map(Math.abs));
  if (afterError < beforeError - 0.01 && afterMax <= beforeMax + 0.1) {
   accepted = {...built, after, afterCents, afterError, afterMax};
   break;
  }
 }
 if (!accepted && originalHoles.length) limitations.push(t("No safe layout with a lower overall error was found for this body."));
 const after = accepted?.after || before;
 const afterCents = accepted?.afterCents || beforeCents;
 let toleranceCents = null;
 if (diameterToleranceMm > 0) {
  const finalDesign = accepted?.design || d;
  const finalHoles = finalDesign.holes;
  const maxima = targets.map(() => -Infinity);
  let skipped = 0;
  for (let index = 0; index < finalHoles.length; index++) {
   const current = finalHoles[index];
   for (const direction of [-1, 1]) {
    const diameter = current.diameter + direction * diameterToleranceMm;
    if (diameter < limits.holeDiameter[0] || diameter > maxDiameter) { skipped++; continue; }
    const perturbed = physicallyValid(finalDesign, finalHoles, index, current.z, diameter);
    if (!perturbed) { skipped++; continue; }
    const holes = finalHoles.slice();
    holes[index] = perturbed;
    const candidate = {...finalDesign, holes};
    if (!sameReturns(candidate)) { skipped++; continue; }
    const simulated = soundingPitches(candidate, audio);
    if (!simulated) { skipped++; continue; }
    const shifted = errors(predict(simulated));
    shifted.forEach((value, open) => {
     maxima[open] = Math.max(maxima[open], Math.abs(value - afterCents[open]));
    });
   }
  }
  toleranceCents = maxima.map(value => Number.isFinite(value) ? value : null);
  limitations.push(t("The tolerance measures sensitivity to individual allowed diameter changes. It excludes combined worst-case error and printability."));
  if (skipped) limitations.push(t("The physical calculation was unavailable for {skipped} of {total} ± tolerance cases because of geometric or diameter limits.", {skipped, total: finalHoles.length * 2}));
 }
 return {
  params: accepted?.params || rawParams(d),
  design: accepted?.design || d,
  rows: targets.map((target, open) => ({
   open, target, before: before[open], after: after[open],
   beforeCents: beforeCents[open], afterCents: afterCents[open],
   ...(toleranceCents ? {toleranceCents: toleranceCents[open]} : {})
  })),
  improved: !!accepted,
  beforeError,
  afterError: accepted?.afterError ?? beforeError,
  beforeMax,
  afterMax: accepted?.afterMax ?? beforeMax,
  limitations
 };
}
