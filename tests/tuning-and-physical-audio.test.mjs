import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import {Worker} from 'node:worker_threads';
import {design, defaults} from '../src/design.js';
import {tuningError, tuningTolerance} from '../src/holes.js';
import {zeroTuneDraft} from '../src/adjust.js';
import {resultParams, zeroTuneHoles, resizeHole} from '../src/ergonomics.js';
import {readAudio, projectJSON, readProject} from '../src/project.js';
import {
 buildAcousticSections,
 inputImpedance,
 boreTransfer,
 boreReflection,
 analyzePhysicalImpedance,
 synthesizePhysical,
 mixPhysicalVoices
} from '../src/physical-audio.js';
import {playableNotes, noteSound} from '../src/playback.js';

function steadyRms(pcm, sr, startS = 0.25, endS = 0.75) {
 const i0 = Math.floor(sr * startS);
 const i1 = Math.min(pcm.length, Math.floor(sr * endS));
 let sum = 0;
 for (let i = i0; i < i1; i++) {
  assert.ok(Number.isFinite(pcm[i]), `Sample ${i} must be finite`);
  sum += pcm[i] * pcm[i];
 }
 return Math.sqrt(sum / Math.max(1, i1 - i0));
}

test('zeroTuneHoles refines single and all holes toward 0 cents while keeping column and angle', () => {
 const raw = {...defaults, holeCount: 4, autoHoleDiameter: false, holeDiameter: 8};
 const base = design(raw);
 // Intentionally detune hole 1 by nudging its Z position via an override
 const h1 = base.holes[1];
 const detunedRaw = {
  ...raw,
  placementResolved: true,
  holeOverrides: base.holes.map((h, i) => ({
   column: h.column,
   z: i === 1 ? Math.max(5, h.z - 2.5) : h.z,
   angle: h.angle,
   diameter: h.diameter
  }))
 };
 const detuned = design(detunedRaw);
 const errBefore = Math.abs(detuned.fingerings[2].cents);
 assert.ok(errBefore > 0.5, `Expected noticeable detune before zero-tune, got ${errBefore}`);

 const single = zeroTuneHoles(detunedRaw, detuned, {index: 1});
 assert.ok(single && !single.unchanged);
 assert.equal(single.design.holes[1].column, detuned.holes[1].column);
 assert.ok(Math.abs(single.design.holes[1].angle - detuned.holes[1].angle) < 1e-6);
 assert.ok(Math.abs(single.design.fingerings[2].cents) < 0.15, `Expected < 0.15c after single zero-tune, got ${single.design.fingerings[2].cents}`);

 const all = zeroTuneHoles(detunedRaw, detuned, {index: null});
 assert.ok(all && !all.unchanged);
 const maxHoleErr = Math.max(...all.design.fingerings.slice(1).map(f => Math.abs(f.cents)));
 assert.ok(maxHoleErr < 0.05, `Expected max hole error < 0.05c after full zero-tune, got ${maxHoleErr}`);
});

const a3Fdm = {...defaults, note: 'A3', layout: 'hex', fdm: true, autoFitFolds: true};

test('all-hole zero tuning adds one pair for an automatic A3 layout, retaining the fixed hole diameter', {timeout: 10000}, async t => {
 const raw = {...a3Fdm, scale: 'custom', customSteps: [5], holeCount: 1};
 const base = design(raw);
 assert.equal(base.n, 3);
 assert.deepEqual(base.fingerings.map(f => f.note), ['A3', 'D4']);
 assert.ok(tuningError(base) > 38);
 assert.equal(zeroTuneHoles(raw, base).unchanged, true);

 const worker = new Worker(new URL('./worker-adapter.mjs', import.meta.url));
 t.after(() => worker.terminate());
 const response = once(worker, 'message');
 worker.postMessage({zeroTuneDraft: {raw, base, index: null}});
 const [{phase, result}] = await response;
 assert.equal(phase, 'placement');
 assert.equal(result.replanned, true);
 assert.equal(result.previousCount, 3);
 assert.equal(result.design.n, 5);
 assert.equal(result.params.count, 0);
 assert.equal(result.params.resolvedCount, 5);
 assert.equal(result.design.holes[0].diameter, 8);
 assert.ok(tuningError(result.design) < 0.5);
 for (const key of ['note', 'layout', 'outer', 'width', 'depth', 'height', 'wall', 'fdm', 'fdmAngle', 'autoHoleDiameter', 'customSteps']) {
  assert.deepEqual(result.params[key], raw[key]);
 }
 const reopened = design(readProject(JSON.parse(projectJSON(result.params))).params);
 assert.deepEqual(reopened.holes, result.design.holes);
 assert.deepEqual(reopened.fingerings, result.design.fingerings);

 for (const lock of [{count: 3}, {foldOffsets: [0]}, {holeOverrides: [{diameter: 8}]}]) {
  const pinned = {...raw, ...lock};
  const original = design(pinned);
  const blocked = zeroTuneDraft(pinned, original);
  assert.equal(blocked.blocked, 'tolerance');
  assert.equal(blocked.unchanged, true);
  assert.equal(blocked.nextError, tuningError(original));
  assert.equal(blocked.design, original);
  assert.equal(blocked.params, pinned);
 }
});

test('all-hole zero tuning can find a tuned A3 layout on the same three pipes and honor manual coordinates', () => {
 const raw = {...a3Fdm, count: 3, holeCount: 3, autoHoleDiameter: true};
 const base = design(raw);
 const {column, z, angle, diameter} = base.holes[0];
 const pin = {column, z, angle, diameter};
 for (const params of [raw, {...raw, holeOverrides: [pin]}]) {
  const original = design(params);
  assert.ok(tuningError(zeroTuneHoles(params, original).design) > 24);
  const result = zeroTuneDraft(params, original);
  assert.equal(result.replanned, true);
  assert.equal(result.design.n, 3);
  assert.equal(result.params.count, 3);
  assert.deepEqual(result.design.fingerings.map(f => f.note), original.fingerings.map(f => f.note));
  assert.ok(result.nextError < 4.7);
  if (params.holeOverrides.length) {
   for (const [key, value] of Object.entries(pin)) assert.equal(result.design.holes[0][key], value);
  }
 }
 const resolved = resultParams(raw, base);
 const exact = design(resolved);
 const blocked = zeroTuneDraft(resolved, exact);
 assert.equal(blocked.blocked, 'tolerance');
 assert.equal(blocked.design, exact);
});

test('resizeHole changes diameter in place, retunes Z, and rejects out-of-range diameters', () => {
 const raw = {...defaults, holeCount: 4, autoHoleDiameter: false, holeDiameter: 8};
 const base = design(raw);
 const beforeZ = base.holes[0].z;
 const beforeCol = base.holes[0].column;

 const res = resizeHole(raw, base, 0, 6);
 assert.ok(res && !res.blocked, 'Resizing hole 0 from 8mm to 6mm should succeed');
 assert.equal(res.design.holes[0].diameter, 6);
 assert.equal(res.design.holes[0].column, beforeCol);
 assert.notEqual(res.design.holes[0].z, beforeZ, 'Z should shift to preserve pitch for smaller hole');
 assert.ok(tuningError(res.design) <= tuningTolerance, `Tuning error ${tuningError(res.design)} exceeded tolerance`);

 // Out of bounds returns null
 assert.equal(resizeHole(raw, base, 0, 99), null);
 assert.equal(resizeHole(raw, base, 0, 0.5), null);

 // Reset to global diameter via null
 const reset = resizeHole(res.params, res.design, 0, null);
 assert.ok(reset && !reset.blocked);
 assert.equal(reset.design.holes[0].diameter, raw.holeDiameter);
});

test('readAudio and projectJSON persist audio.model with safe fallback', () => {
 assert.equal(readAudio().model, 'physical');
 assert.equal(readAudio({model: 'simple'}).model, 'simple');
 assert.equal(readAudio({model: 'physical'}).model, 'physical');
 assert.equal(readAudio({model: 'bogus'}).model, 'physical');

 const json = projectJSON(defaults, {...readAudio(), model: 'physical'});
 const parsed = readProject(JSON.parse(json));
 assert.equal(parsed.audio.model, 'physical');
});

test('Complex TMM impedance reflects geometry, loss scale, open holes, slider, and FDM', () => {
 const d = design({holeCount: 4});
 const notes = playableNotes(d);
 const closed = analyzePhysicalImpedance(d, notes[0].modes, {fingering: 0});
 const highLoss = analyzePhysicalImpedance(d, notes[0].modes, {fingering: 0, lossScale: 3});
 const open2 = analyzePhysicalImpedance(d, notes[2].modes, {fingering: 2});

 assert.ok(closed.fundamental.frequency < notes[0].modes[0], 'Viscothermal boundary layer lowers physical fundamental');
 assert.ok(closed.fundamental.centsShift < -5 && closed.fundamental.centsShift > -120);
 assert.ok(closed.fundamental.ratio > highLoss.fundamental.ratio, 'Higher lossScale reduces impedance peak');
 assert.ok(closed.fundamental.Q > highLoss.fundamental.Q, 'Higher lossScale reduces Q factor');
 assert.ok(open2.fundamental.frequency > closed.fundamental.frequency * 1.15, 'Opening 2 toneholes raises pitch');
 assert.ok(open2.cutoff > open2.fundamental.frequency, 'Open holes report positive Benade cutoff frequency');

 // Slider travel lengthens wide bore and lowers f1 monotonically
 const ds = design({note: 'G2', sliderSteps: 2});
 const sNotes = playableNotes(ds);
 const s0 = analyzePhysicalImpedance(ds, sNotes[0].modes, {travel: sNotes[0].travel});
 const s2 = analyzePhysicalImpedance(ds, sNotes[2].modes, {travel: sNotes[2].travel});
 assert.ok(s2.fundamental.frequency < s0.fundamental.frequency, 'Extended slider lowers fundamental');
 assert.ok(Math.abs(s2.fundamental.centsShift - s0.fundamental.centsShift) < 20, 'Slider shift matches wide-bore lengthening');

 // Complex impedance, aperture radiation transfer & reflection sanity
 const model = buildAcousticSections(d, {fingering: 2});
 const fCheck = open2.fundamental.frequency;
 const z = inputImpedance(model, fCheck);
 const tr = boreTransfer(model, fCheck);
 assert.ok(Number.isFinite(z[0]) && Number.isFinite(z[1]) && z[0] > 0);
 const zMag = Math.hypot(z[0], z[1]);
 assert.ok(Math.hypot(tr[0] - z[0], tr[1] - z[1]) / zMag < 1e-10, 'boreTransfer Z_in must match inputImpedance');
 assert.ok(Number.isFinite(tr[2]) && Number.isFinite(tr[3]) && Math.hypot(tr[2], tr[3]) > 0.01, 'boreTransfer must return finite nonzero H_rad');
 const refl = boreReflection(model);
 assert.ok(refl.lags.length > 20);
});

test('a narrow tonehole has finite inner inertance when open and cavity compliance when closed', () => {
 const r = 0.0045, boreR = 0.09, wall = 0.0002, f = 60;
 const c0 = 343, density = 1.204, omega = 2 * Math.PI * f;
 const holeArea = Math.PI * r ** 2;
 // A nearly blocked downstream exit isolates the shunt from downstream flow.
 const junction = {kind: 'hole', r, boreR, wall};
 const model = {
  c0, boreRadius: boreR, exitRadius: 1e-12, endCorrection: 0.6133,
  inletZ0: density * c0 / (Math.PI * boreR ** 2)
 };
 for (const open of [true, false]) {
  const branch = {...model, sections: [{...junction, open}]};
  const [re, im] = inputImpedance(branch, f);
  const [transferRe, transferIm] = boreTransfer(branch, f);
  assert.ok(re > 0);
  assert.ok(Math.hypot(re - transferRe, im - transferIm) <= 1e-12 * Math.hypot(re, im));
  if (open) {
   const effectiveLength = im * holeArea / (density * omega);
   const lowFrequencyLength = wall + (0.82 + model.endCorrection) * r;
   assert.ok(Math.abs(effectiveLength / lowFrequencyLength - 1) < 0.05);
  } else {
   const compliance = holeArea * wall / (density * c0 ** 2);
   assert.ok(Math.abs(im * omega * compliance + 1) < 0.05);
  }
 }
});

test('printed mouthpiece length reaches the membrane and high notes find an interior resonance', () => {
 const shortCup = design({note: 'C2', headChamberHeight: 10});
 const tallCup = design({note: 'C2', headChamberHeight: 30});
 const shortResult = analyzePhysicalImpedance(shortCup, shortCup.modes, {points: 32});
 const tallResult = analyzePhysicalImpedance(tallCup, tallCup.modes, {points: 32});
 assert.ok(tallResult.fundamental.frequency < shortResult.fundamental.frequency - 0.5,
  'A taller printed mouthpiece must lengthen the air column and lower the resonance');
 assert.ok(tallResult.model.totalLength > shortResult.model.totalLength + 0.019);

 const uncorrected = design({mode: 'length', length: 1000, headCorrection: 0});
 const shortened = design({mode: 'length', length: 1000, headCorrection: -20});
 const baseModel = buildAcousticSections(uncorrected);
 const shortModel = buildAcousticSections(shortened);
 assert.ok(Math.abs((baseModel.totalLength - shortModel.totalLength) - 0.020) < 1e-6,
  'Negative head correction should shorten the effective inlet beyond the socket');
 assert.ok(analyzePhysicalImpedance(shortened, shortened.modes, {points: 32}).fundamental.frequency
  > analyzePhysicalImpedance(uncorrected, uncorrected.modes, {points: 32}).fundamental.frequency);

 for (const note of ['C5', 'A5']) {
  const d = design({note});
  const a = analyzePhysicalImpedance(d, d.modes, {points: 32});
  const f = a.fundamental.frequency;
  const z = freq => Math.hypot(...inputImpedance(a.model, freq));
  assert.ok(f < d.modes[0] * 0.9 && f > d.modes[0] * 0.6);
  assert.ok(z(f) > z(f * 0.98) && z(f) > z(f * 1.02),
   `${note} physical fundamental must be a peak, not a search boundary`);
 }
});

function spectralMetrics(pcm, sr, f0) {
 const N = 8192;
 const off = Math.min(Math.max(0, pcm.length - N), Math.floor(sr * 0.3));
 const re = new Float64Array(N);
 const im = new Float64Array(N);
 for (let i = 0; i < N; i++) {
  const w = 0.5 * (1 - Math.cos(2 * Math.PI * i / (N - 1)));
  re[i] = pcm[off + i] * w;
 }
 for (let i = 1, j = 0; i < N; i++) {
  let bit = N >> 1;
  for (; j & bit; bit >>= 1) j ^= bit;
  j ^= bit;
  if (i < j) {
   const t = re[i]; re[i] = re[j]; re[j] = t;
  }
 }
 for (let len = 2; len <= N; len <<= 1) {
  const half = len >> 1;
  const ang = -2 * Math.PI / len;
  const wr0 = Math.cos(ang), wi0 = Math.sin(ang);
  for (let i = 0; i < N; i += len) {
   let wr = 1, wi = 0;
   for (let j = 0; j < half; j++) {
    const ur = re[i + j], ui = im[i + j];
    const vr = re[i + j + half] * wr - im[i + j + half] * wi;
    const vi = re[i + j + half] * wi + im[i + j + half] * wr;
    re[i + j] = ur + vr; im[i + j] = ui + vi;
    re[i + j + half] = ur - vr; im[i + j + half] = ui - vi;
    const nwr = wr * wr0 - wi * wi0;
    wi = wr * wi0 + wi * wr0;
    wr = nwr;
   }
  }
 }
 const df = sr / N;
 let eTot = 0, eAbove250 = 0, centNum = 0, eHarm = 0, eInter = 0;
 for (let k = 1; k < N / 2; k++) {
  const f = k * df;
  const p = re[k] * re[k] + im[k] * im[k];
  eTot += p;
  centNum += f * p;
  if (f >= 250) eAbove250 += p;
  if (f > f0 * 0.5 && f < 4000) {
   const hNear = Math.round(f / f0);
   const dist = Math.abs(f - hNear * f0);
   if (hNear >= 1 && dist <= Math.max(df * 3, f0 * 0.12)) eHarm += p;
   else eInter += p;
  }
 }
 const harmPow = h => {
  const k0 = Math.round(h * f0 / df);
  let mx = 0;
  for (let k = Math.max(1, k0 - 2); k <= Math.min(N / 2 - 1, k0 + 2); k++) {
   mx = Math.max(mx, re[k] * re[k] + im[k] * im[k]);
  }
  return mx;
 };
 const h1 = harmPow(1) || 1e-30;
 return {
  centroid: centNum / (eTot || 1),
  above250Ratio: eAbove250 / (eTot || 1),
  h2Db: 10 * Math.log10((harmPow(2) || 1e-30) / h1),
  snrDb: 10 * Math.log10((eHarm || 1e-30) / (eInter || 1e-30))
 };
}

test('physical thin-film synthesis keeps a clear fundamental, valve harmonics, and geometry sensitivity', () => {
 const sr = 44100;
 const d = design({note: 'C2'});
 const f0 = analyzePhysicalImpedance(d, d.modes, {points: 32}).fundamental.frequency;

 const pcmMid = synthesizePhysical(d, d.modes, {duration: 0.9, sampleRate: sr, brightness: 0.55});
 const pcmDark = synthesizePhysical(d, d.modes, {duration: 0.9, sampleRate: sr, brightness: 0.15});
 const pcmBright = synthesizePhysical(d, d.modes, {duration: 0.9, sampleRate: sr, brightness: 0.9});

 const mMid = spectralMetrics(pcmMid, sr, f0);
 const mDark = spectralMetrics(pcmDark, sr, f0);
 const mBright = spectralMetrics(pcmBright, sr, f0);
 assert.ok(mMid.h2Db > -18 && mMid.h2Db < 8, `H2 should be present without burying H1 (got ${mMid.h2Db.toFixed(1)} dB)`);
 assert.ok(mMid.above250Ratio > 0.08 && mMid.above250Ratio < 0.35,
  `Film presence should accompany the bore fundamental (got ${(mMid.above250Ratio * 100).toFixed(1)}%)`);
 assert.ok(mMid.snrDb > 28, `Harmonic SNR must stay clean without hollow pipe noise (got ${mMid.snrDb.toFixed(1)} dB)`);
 assert.ok(mBright.centroid > mMid.centroid && mMid.centroid > mDark.centroid && mBright.centroid > mDark.centroid * 1.20,
  `Film contact and damping should make brightness audible (dark=${mDark.centroid.toFixed(0)}, mid=${mMid.centroid.toFixed(0)}, bright=${mBright.centroid.toFixed(0)})`);

 // Compare relative brightness at the fixed listening point. The aperture
 // path now changes with the body, so the absolute centroid gap also moves.
 const dWide = design({note: 'C2', outer: 32});
 const dNarrow = design({note: 'C2', outer: 15});
 const fWide = analyzePhysicalImpedance(dWide, dWide.modes, {points: 32}).fundamental.frequency;
 const fNarrow = analyzePhysicalImpedance(dNarrow, dNarrow.modes, {points: 32}).fundamental.frequency;
 const mWide = spectralMetrics(synthesizePhysical(dWide, dWide.modes, {duration: 0.9, sampleRate: sr, brightness: 0.55}), sr, fWide);
 const mNarrow = spectralMetrics(synthesizePhysical(dNarrow, dNarrow.modes, {duration: 0.9, sampleRate: sr, brightness: 0.55}), sr, fNarrow);
 const mLoss = spectralMetrics(synthesizePhysical(d, d.modes, {duration: 0.9, sampleRate: sr, brightness: 0.55, lossScale: 3}), sr, f0);
 assert.ok(mNarrow.centroid > mWide.centroid * 1.08, `Narrow bore should sound drier/brighter than wide bore (wide=${mWide.centroid.toFixed(0)}, narrow=${mNarrow.centroid.toFixed(0)})`);
 assert.ok(mLoss.centroid > mMid.centroid + 5, `Higher lossScale should attenuate bore body relative to direct film (normal=${mMid.centroid.toFixed(0)}, loss3=${mLoss.centroid.toFixed(0)})`);
});

test('synthesizePhysical and mixPhysicalVoices produce clean sustained oscillation for closed, open, A3, impulse, and drone', () => {
 const sr = 44100;
 const d = design({holeCount: 4});
 const notes = playableNotes(d);

 // Closed and open-hole sustained self-oscillation must both speak strongly
 const pcmClosed = synthesizePhysical(d, notes[0].modes, {duration: 0.9, sampleRate: sr, fingering: 0});
 const pcmOpen2 = synthesizePhysical(d, notes[2].modes, {duration: 0.9, sampleRate: sr, fingering: 2});
 assert.ok(steadyRms(pcmClosed, sr) > 0.03, 'Closed bore must sustain strong oscillation');
 assert.ok(steadyRms(pcmOpen2, sr) > 0.03, 'Open toneholes must sustain strong oscillation');

 // Impulse excitation must decay cleanly
 const pcmImp = synthesizePhysical(d, notes[0].modes, {duration: 0.9, sampleRate: sr, fingering: 0, excitation: 'impulse'});
 const early = steadyRms(pcmImp, sr, 0.0, 0.08);
 const late = steadyRms(pcmImp, sr, 0.6, 0.85);
 assert.ok(early > late * 5, `Impulse response should decay (early=${early}, late=${late})`);

 // Higher register A3 fixture with open holes
 const a3Raw = JSON.parse(readFileSync(new URL('./fixtures/a3-three-tubes.json', import.meta.url), 'utf8'));
 const dA3 = design(a3Raw.params || a3Raw);
 const a3Notes = playableNotes(dA3);
 const pcmA3 = synthesizePhysical(dA3, a3Notes[2].modes, {duration: 0.8, sampleRate: sr, fingering: 2});
 assert.ok(steadyRms(pcmA3, sr) > 0.025, 'A3 open-hole note must sustain cleanly');

 // One final gain bound protects full-volume playback without changing the
 // relative bore/film spectrum; the membrane release should end cleanly.
 const loud = synthesizePhysical(dA3, a3Notes[2].modes, {duration: 1.55, sampleRate: sr, fingering: 2, volume: 1});
 let peak = 0;
 for (const sample of loud) peak = Math.max(peak, Math.abs(sample));
 assert.ok(peak <= 0.981, `Full-volume sample peak must stay bounded (got ${peak})`);
 const body = steadyRms(loud, sr, 0.45, 0.85);
 const tail = steadyRms(loud, sr, 1.45, 1.55);
 assert.ok(tail < body * 0.15, `Sustained note should release without a long echo (tail/body=${tail / body})`);

 // Drone mix & noteSound dispatch
 const dDrone = design({droneNote: 'G1'});
 const dn = playableNotes(dDrone)[0];
 const simpleBuf = noteSound(dDrone, dn, {...readAudio(), duration: 0.5, sampleRate: sr, model: 'simple'});
 const physBuf = noteSound(dDrone, dn, {...readAudio(), duration: 0.5, sampleRate: sr, model: 'physical'});
 assert.equal(simpleBuf.length, physBuf.length);
 let diff = 0;
 for (let i = 0; i < simpleBuf.length; i += 32) diff += Math.abs(simpleBuf[i] - physBuf[i]);
 assert.ok(diff > 1, 'Physical model output must differ from simplified modal synthesis');

 const droneOnly = mixPhysicalVoices(dDrone, dn.modes, dDrone.drone.modes, {duration: 0.5, sampleRate: sr, droneLevel: 0.4});
 assert.ok(steadyRms(droneOnly, sr, 0.15, 0.4) > 0.02);
});
