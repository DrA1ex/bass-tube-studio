import {t} from './i18n.js';
// Geometry-based physical acoustic simulation for a thin-film membranophone:
// 1) Complex lossy Transfer-Matrix Method (TMM) along the actual segmented 3D bore
//    (mouthpiece seat, conical transition, straight legs, round/FDM bends,
//    open & closed side toneholes, optional end slider, Levine-Schwinger radiation)
//    computing both input impedance Z_in(f) and open-end/tonehole radiation transfer H_rad(f).
// 2) Coupled unilateral blown-open thin-film membrane valve (sized from mouthpieceSpec)
//    driving the exact TMM bore modes + direct thin-film radiation through the open
//    retaining-ring cross grille (or causal linear bore impulse in 'impulse' mode).
import {holeMouth} from './holes.js';
import {filmRadiator} from './film-radiation.js';
import {radiatorSpectrum} from './physical-radiators.js';
import {roofAngle, roofProfile} from './fdm.js';
import {mouthpieceSpec} from './mouthpiece.js';
import {readPhysicalCalibration} from './physical-calibration.js';
import {readApplicableAcousticReturns} from './acoustic-returns.js';
import {bendAcousticRatios} from './bend-acoustics.js';
import {returnSliderPath} from './return-slider-path.js';
import {sliderModes} from './slider.js';
import {synthesizeWhistle} from './whistle-audio.js';
import {openToneholeRadiation, toneholeInnerCorrection} from './tonehole.js';

const RHO = 1.204;
const NU = 1.51e-5;
const PR = 0.71;
const GAMMA = 1.4;
const C_VT = 1 + (GAMMA - 1) / Math.sqrt(PR);
const C_ZC = 1 - (GAMMA - 1) / Math.sqrt(PR);

const SIM_RATE = 22050;
const FFT_SIZE = 4096;

// Build an ordered list of physical acoustic elements from inlet (s = 0) to exit (s = L_total).
// Units inside sections are SI (metres).
export function buildAcousticSections(d, {fingering = 0, travel = 0, drone = false, calibration} = {}) {
 const p = d.p;
 const cal = readPhysicalCalibration(calibration);
 const n = drone ? d.drone.n : d.n;
 const movingReturns = !drone && d.slider?.returns?.length;
 const slider = drone || movingReturns ? null : d.slider;
 const L = drone ? d.drone.L : d.L + (movingReturns ? movingReturns * 2 * travel : 0);
 const allSegs = d.segments || [];
 const rawSegs = movingReturns ? returnSliderPath(d, travel) : drone
  ? allSegs.slice(Math.max(0, 2 * d.n - 1))
  : allSegs.slice(0, Math.max(0, 2 * n - 1));

 const sections = [];
 const sa = p.sa / 1000;
 const a = p.a / 1000;

 // 1. Printed mouthpiece air column, from the film-side lip down to the tube socket.
 // The socket overlaps the tube: its depth is already in seatLen below, so only
 // the height above socketDepth is new acoustic length. Chamber-height controls
 // move rimZ and boreFlareStartZ and therefore change this input impedance.
 const whistle = p.whistle;
 const mp = whistle ? null : mouthpieceSpec(d);
 const neck = whistle?.neck ?? (mp.rimZ - mp.socketDepth);
 // Virtual listening point elevated 45 degrees on the -Y side. The
 // whistle preview uses closer pickup to retain a usable window signal
 // with nearby open holes. The exciter distance is the pressure reference.
 const first = rawSegs[0], last = rawSegs.at(-1);
 const [edgeX, edgeY, edgeZ] = whistle?.edgePoint ?? [0, 0, neck];
 const yaw = whistle?.azimuth ?? 0;
 const exciterX = Math.cos(yaw) * edgeX - Math.sin(yaw) * edgeY;
 const exciterY = Math.sin(yaw) * edgeX + Math.cos(yaw) * edgeY;
 const micDistance = whistle ? 0.25 : 1;
 const micOffset = micDistance * Math.SQRT1_2;
 const path = ([x,y,z]) => {
  if (!first || ![x,y,z,first.x,first.y,first.z0].every(Number.isFinite)) return null;
  const dx=(x-first.x-exciterX)*.001, dy=(y-first.y-exciterY)*.001+micOffset;
  const dz=(z-first.z0-edgeZ)*.001-micOffset;
  const distance=Math.hypot(dx,dy,dz);
  return {extra:distance-micDistance,gain:micDistance/distance};
 };
 const exitPath = last && path([last.x,last.y,last.z1-(slider ? travel+slider.flange : 0)]);
 const lipR = whistle ? sa : mp.innerLipIR / 1000;
 const throatR = whistle ? sa : mp.innerIR / 1000;
 let flareLen = whistle ? 0 : Math.max(0, mp.rimZ - mp.boreFlareStartZ) / 1000;
 let throatLen = whistle ? neck / 1000 : Math.max(0, mp.boreFlareStartZ - mp.socketDepth) / 1000;
 let seatLen = p.seatLength / 1000;
 if (!whistle && p.headCorrection >= 0) {
  seatLen += p.headCorrection / 1000;
 } else if (!whistle) {
  // A negative tuning correction removes effective length from the socket,
  // then the straight throat, then the flare. Keep a finite inlet section.
  let remove = -p.headCorrection / 1000;
  const seatCut = Math.min(remove, Math.max(0, seatLen - 0.0005));
  seatLen -= seatCut; remove -= seatCut;
  const throatCut = Math.min(remove, throatLen);
  throatLen -= throatCut; remove -= throatCut;
  flareLen = Math.max(0.0005, flareLen - remove);
 }
 if (flareLen > 1e-6) {
  const steps = 8;
  for (let i = 0; i < steps; i++) {
   const r = lipR + (throatR - lipR) * (i + 0.5) / steps;
   sections.push({kind: 'cyl', len: flareLen / steps, r, rh: r, lossMul: 1});
  }
 }
 if (throatLen > 1e-6) sections.push({kind: 'cyl', len: throatLen, r: throatR, rh: throatR, lossMul: 1});

 // Tube socket seat + explicit head correction from the user's tuning model.
 sections.push({kind: 'cyl', len: seatLen, r: sa, rh: sa, lossMul: 1});

 // 2. Conical transition (16 cylindrical steps from sa to a).
 const tr = (p.transitionResolved || 0) / 1000;
 if (tr > 1e-6) {
  const steps = 16;
  const segL = tr / steps;
  for (let i = 0; i < steps; i++) {
   const r = sa + (a - sa) * (i + 0.5) / steps;
   sections.push({kind: 'cyl', len: segL, r, rh: r, lossMul: 1});
  }
 }

 // 3. Main folded bore segments interleaved with exact tonehole positions.
 const holes = (!drone && d.holes?.length)
  ? d.holes.map((h, idx) => ({
     path: path(holeMouth(d,h)),
     s: h.s,
     r: h.diameter * 0.0005,
     open: idx < fingering,
     hole: idx + 1,
     wall: p.wall / 1000
    })).sort((u, v) => u.s - v.s)
  : [];

 const piR = Math.PI * p.R;
 const bendCurvLoss = p.R > 0 ? 1 + 0.35 * Math.min(1, (p.a / p.R) ** 2) : 1;
 const bendCorr = whistle ? 0 : (p.bendCorrection || 0) / 1000;
 const bend3d = !whistle && cal.bend3d === 1;
 const cad = bend3d && !drone ? readApplicableAcousticReturns(d) : null;
 const stubLengths = cad?.sections.map(section => (section.nominalLength - piR) / 2);
 let bend3dSource = null;

 // Walk physical segments starting after p.joint.
 let cursor = 0;
 let holeIdx = 0;
 const joint = p.joint || 0;
 const mainEnd = slider ? Math.max(joint, L - slider.tenon + travel) : L;
 const fieldBoundaries = bend3d || movingReturns ? [[joint, sections.length]] : null;

 const emitStraightSpan = (s0, s1, radius = a) => {
  const start = Math.max(s0, joint);
  const end = Math.min(s1, mainEnd);
  if (end <= start + 1e-6) return;
  if (movingReturns) fieldBoundaries.push([start, sections.length]);
  let pos = start;
  while (holeIdx < holes.length && holes[holeIdx].s <= end + 1e-6) {
   const h = holes[holeIdx++];
   if (h.s < pos - 1e-6) continue;
   const lenMm = h.s - pos;
   if (lenMm > 1e-5) {
    sections.push({kind: 'cyl', len: lenMm / 1000, r: radius, rh: radius, lossMul: 1});
   }
   sections.push({kind: 'hole', path:h.path, r: h.r, wall: h.wall, open: h.open, boreR: radius, hole: h.hole});
   pos = h.s;
  }
  if (end - pos > 1e-5) {
   sections.push({kind: 'cyl', len: (end - pos) / 1000, r: radius, rh: radius, lossMul: 1});
  }
  if (movingReturns) fieldBoundaries.push([end, sections.length]);
 };

 if (rawSegs.length) {
  for (const [index, seg] of rawSegs.entries()) {
   const segLen = seg.kind === 'turn' ? piR : Math.abs(seg.z1 - seg.z0);
   const s0 = cursor;
   const s1 = cursor + segLen;
   cursor = s1;
   if (s1 <= joint + 1e-6 || s0 >= mainEnd - 1e-6) continue;
   if (seg.kind === 'turn') {
    const start = Math.max(s0, joint);
    const end = Math.min(s1, mainEnd);
    if (cad) {
     const turnIndex = (index - 1) / 2;
     const {massLength, volumeLength} = cad.sections[turnIndex];
     const stub = stubLengths[turnIndex];
     const r = a * Math.pow(volumeLength / massLength, .25);
     // Keep the equivalent hydraulic radius used by the independent CAD
     // benchmark. Those summaries have no measured wetted perimeters.
     fieldBoundaries.push([start - stub, sections.length]);
     sections.push({kind: 'cyl', len: Math.sqrt(massLength * volumeLength) / 1000, r, rh:r, lossMul:bendCurvLoss});
     fieldBoundaries.push([end + stub, sections.length]);
     bend3dSource = 'cad';
     continue;
    }

    const physicalLen = (end - start) / 1000;
    const legacyLength = Math.max(0.0005, physicalLen + bendCorr);
    const wholeTurn = end - start >= piR - 1e-6;
    const shaped = (seg.fdm ?? p.fdm) && p.R > 0;
    const ratios = bend3d && (!shaped || wholeTurn)
     ? bendAcousticRatios(shaped === p.fdm ? p : {...p, fdm: shaped}, seg.sign)
     : null;
    // Match first-order volume and inertance with an equivalent cylinder.
    // The user's additive round-bore correction is applied once to each.
    const mass = ratios ? Math.max(.0005, physicalLen * ratios.massRatio + bendCorr) : legacyLength;
    const volume = ratios ? Math.max(.0005, physicalLen * ratios.volumeRatio + bendCorr) : legacyLength;
    const len = ratios ? Math.sqrt(mass * volume) : legacyLength;
    const r = ratios ? a * Math.pow(volume / mass, .25) : a;
    if (ratios) bend3dSource = 'geometry';
    fieldBoundaries?.push([start, sections.length]);
    const steps = shaped ? Math.max(1, Math.ceil(16 * (end - start) / piR)) : 1;
    for (let j = 0; j < steps; j++) {
     let rh = a;
     if (shaped) {
      // The physical wetted perimeter still sets the hydraulic loss radius.
      const center = start + (j + 0.5) * (end - start) / steps;
      const theta = (center - s0) / p.R;
      const angle = roofAngle(p.fdmAngle, Math.sin(theta));
      const perimeter = roofProfile(p.a, angle).perimeter;
      rh = a * (2 * Math.PI * p.a) / perimeter;
     }
     sections.push({kind: 'cyl', len: len / steps, r, rh, lossMul: bendCurvLoss});
    }
    fieldBoundaries?.push([end, sections.length]);
   } else {
    emitStraightSpan(s0 + (stubLengths?.[index / 2 - 1] || 0), s1 - (stubLengths?.[index / 2] || 0), (seg.radius ?? p.a) / 1000);
   }
  }
 } else {
  // Fallback if segments are absent (e.g. minimal unit-test geometry).
  emitStraightSpan(joint, mainEnd);
 }

 // Flush any remaining holes that sit at or near the end.
 while (holeIdx < holes.length) {
  const h = holes[holeIdx++];
  sections.push({kind: 'hole', path:h.path, r: h.r, wall: h.wall, open: h.open, boreR: a, hole: h.hole});
 }
 fieldBoundaries?.push([mainEnd, sections.length]);

 // 4. Telescoping end slider (if present): narrow insert has constant length tenon + flange,
 // while pulling out by `travel` exposes extra wide bore before the insert.
 let exitRadius = a;
 if (slider) {
  const sr = slider.inner / 1000;
  const sLen = Math.max(0.0005, (slider.tenon + slider.flange) / 1000);
  sections.push({kind: 'cyl', len: sLen, r: sr, rh: sr, lossMul: 1});
  exitRadius = sr;
 }

 const stopped = !!(whistle && p.termination === 'stopped');
 const inletZ0 = RHO * p.speed / (Math.PI * lipR * lipR);
 let fieldAnchors;
 if (bend3dSource || movingReturns) {
  const positions = [0];
  for (const section of sections) positions.push(positions.at(-1) + (section.len || 0));
  fieldAnchors = fieldBoundaries.map(([s, i]) => [s, positions[i]]);
 }
 return {
  sections,
  bend3dSource,
  fieldAnchors,
  c0: p.speed,
  endCorrection: stopped ? 0 : p.endCorrection ?? 0.6,
  exitRadius, exitPath: stopped ? null : exitPath, stopped,
  ...(whistle ? {mouthCorrection: p.whistleMouthCorrection / 1000,
   windowRadius: Math.sqrt(whistle.width * whistle.window / Math.PI) / 1000} : {}),
  inletRadius: lipR,
  boreRadius: a,
  inletZ0,
  // Effective inlet compliance is a shunt at the membrane plane, not another
  // tube section. 1 ml = 1e-6 m³; C = V/(rho*c²) in m³/Pa.
  inletCompliance: whistle ? 0 : cal.complianceMl * 1e-6 / (RHO * p.speed * p.speed),
  inletComplianceMl: whistle ? 0 : cal.complianceMl,
  totalLength: sections.reduce((sum, section) => sum + (section.len || 0), 0)
 };
}

// Shunt and half-series impedances of the symmetric tonehole T junction.
// Write the complex shunt into per-call scratch and return the half-series reactance.
function toneholeImpedance(sec, omega, k0, c0, ls, shunt) {
 // Side-branch tonehole (Keefe/Nederveen model): shunt chimney + small series correction.
 const rh = sec.r;
 const boreR = sec.boreR;
 const shArea = Math.PI * rh * rh;
 const z0h = RHO * c0 / shArea;
 const rvH = Math.max(1.5, rh * Math.sqrt(omega / NU));
 const invRvH = 1 / (Math.SQRT2 * rvH);
 const zcFracH = C_ZC * invRvH;
 const zchr = z0h * (1 + zcFracH);
 const zchi = -z0h * zcFracH;
 const alphaH = k0 * C_VT * invRvH * ls;
 const betaH = k0 * (1 + C_VT * invRvH);

 // Series negative length correction (half on each side of the shunt).
 const ratio = rh / boreR;
 const ta = (sec.open ? -0.47 : -0.12) * rh * Math.pow(ratio, 4);
 const zaHalfI = 0.5 * (RHO * omega / (Math.PI * boreR * boreR)) * ta;

 let zsr, zsi;
 if (sec.open) {
  const tEff = sec.wall + toneholeInnerCorrection(rh, boreR);
  const kah = k0 * rh;
  const kah2 = kah * kah;
  const zrad_r = z0h * (kah2 / (4 + kah2));
  const zrad_i = z0h * (openToneholeRadiation * kah / (1 + 0.35 * kah2));

  const al = alphaH * tEff;
  const bl = betaH * tEff;
  const e2 = Math.exp(-2 * al);
  const cos2b = Math.cos(2 * bl);
  const sin2b = Math.sin(2 * bl);
  const denT = 1 + e2 * e2 + 2 * e2 * cos2b;
  const tr = (1 - e2 * e2) / denT;
  const ti = (2 * e2 * sin2b) / denT;

  const num_r = zrad_r + (zchr * tr - zchi * ti);
  const num_i = zrad_i + (zchr * ti + zchi * tr);
  const den_r = zchr + (zrad_r * tr - zrad_i * ti);
  const den_i = zchi + (zrad_r * ti + zrad_i * tr);
  const dd = den_r * den_r + den_i * den_i || 1e-30;
  const rat_r = (num_r * den_r + num_i * den_i) / dd;
  const rat_i = (num_i * den_r - num_r * den_i) / dd;
  zsr = zchr * rat_r - zchi * rat_i;
  zsi = zchr * rat_i + zchi * rat_r;
 } else {
  // Closed hole cavity: Z_s = Z_ch / tanh(Gamma_h * t_closed).
  const tClosed = sec.wall;
  const al = alphaH * tClosed;
  const bl = betaH * tClosed;
  const e2 = Math.exp(-2 * al);
  const cos2b = Math.cos(2 * bl);
  const sin2b = Math.sin(2 * bl);
  const denT = 1 + e2 * e2 + 2 * e2 * cos2b;
  const tr = (1 - e2 * e2) / denT;
  const ti = (2 * e2 * sin2b) / denT;
  const td = tr * tr + ti * ti || 1e-30;
  zsr = (zchr * tr + zchi * ti) / td;
  zsi = (zchi * tr - zchr * ti) / td;
 }
 shunt[0] = zsr;
 shunt[1] = zsi;
 return zaHalfI;
}

function whistleWindowLoad(model, k) {
 const ka2 = (k * model.windowRadius) ** 2;
 const z0 = RHO * model.c0 / (Math.PI * model.windowRadius ** 2);
 return [z0 * ka2 / (4 + ka2), model.inletZ0 * k * model.mouthCorrection];
}

// Evaluates exact complex input impedance Z_in(f) = [re, im] from exit back to inlet.
export function inputImpedance(model, f, lossScale = 1, out = [0, 0]) {
 if (model.windowRadius) {
  const values = boreTransfer(model, f, lossScale);
  out[0] = values[0];
  out[1] = values[1];
  return out;
 }
 const c0 = model.c0;
 const omega = 2 * Math.PI * Math.max(0.5, f);
 const k0 = omega / c0;
 const ls = Math.max(0.05, lossScale);

 // Open-end Levine-Schwinger complex radiation impedance at exitRadius.
 const rExit = model.exitRadius;
 const sExit = Math.PI * rExit * rExit;
 const z0Exit = RHO * c0 / sExit;
 const ka = k0 * rExit;
 const ka2 = ka * ka;
 let zr = z0Exit * (ka2 / (4 + ka2));
 let zi = z0Exit * (model.endCorrection * ka / (1 + 0.35 * ka2));

 const shunt = [0, 0];
 const secs = model.sections;
 for (let i = secs.length - 1; i >= 0; i--) {
  const sec = secs[i];
  if (sec.kind === 'cyl') {
   const r = sec.r;
   const area = Math.PI * r * r;
   const z0 = RHO * c0 / area;
   const rv = Math.max(1.5, sec.rh * Math.sqrt(omega / NU));
   const invRv = 1 / (Math.SQRT2 * rv);
   const zcFrac = C_ZC * invRv;
   const zcr = z0 * (1 + zcFrac);
   const zci = -z0 * zcFrac;

   const alpha = k0 * C_VT * invRv * ls * sec.lossMul;
   const beta = k0 * (1 + C_VT * invRv);
   const al = alpha * sec.len;
   const bl = beta * sec.len;

   // Compute tanh(al + j*bl) stably without overflow for large al.
   let tr, ti;
   if (al > 18) {
    tr = 1;
    ti = 0;
   } else {
    const e2 = Math.exp(-2 * al);
    const cos2b = Math.cos(2 * bl);
    const sin2b = Math.sin(2 * bl);
    const den = 1 + e2 * e2 + 2 * e2 * cos2b;
    tr = (1 - e2 * e2) / den;
    ti = (2 * e2 * sin2b) / den;
   }

   // num = Z_out + Zc * tanh
   const zct_r = zcr * tr - zci * ti;
   const zct_i = zcr * ti + zci * tr;
   const num_r = zr + zct_r;
   const num_i = zi + zct_i;

   // den = Zc + Z_out * tanh
   const zt_r = zr * tr - zi * ti;
   const zt_i = zr * ti + zi * tr;
   const den_r = zcr + zt_r;
   const den_i = zci + zt_i;

   // ratio = num / den
   const dd = den_r * den_r + den_i * den_i || 1e-30;
   const rat_r = (num_r * den_r + num_i * den_i) / dd;
   const rat_i = (num_i * den_r - num_r * den_i) / dd;

   // Z_in = Zc * ratio
   zr = zcr * rat_r - zci * rat_i;
   zi = zcr * rat_i + zci * rat_r;
  } else {
   const zaHalfI = toneholeImpedance(sec, omega, k0, c0, ls, shunt);
   const zsr = shunt[0], zsi = shunt[1];
   zi += zaHalfI;

   // Parallel combination: Z = (Z * Zs) / (Z + Zs)
   const num_r = zr * zsr - zi * zsi;
   const num_i = zr * zsi + zi * zsr;
   const den_r = zr + zsr;
   const den_i = zi + zsi;
   const dd = den_r * den_r + den_i * den_i || 1e-30;
   zr = (num_r * den_r + num_i * den_i) / dd;
   zi = (num_i * den_r - num_r * den_i) / dd + zaHalfI;
  }
 }

 const susceptance = omega * (model.inletCompliance || 0);
 if (susceptance) {
  // Z_loaded = Z_bore / (1 + j*omega*C*Z_bore). This is the only
  // application of the inlet shunt; the printed bore remains unchanged.
  const dr = 1 - susceptance * zi;
  const di = susceptance * zr;
  const dd = dr * dr + di * di || 1e-30;
  out[0] = (zr * dr + zi * di) / dd;
  out[1] = (zi * dr - zr * di) / dd;
 } else {
  out[0] = zr;
  out[1] = zi;
 }
 return out;
}

// Evaluate both exact complex input impedance Z_in(f) AND open-aperture acoustic
// radiation transfer H_rad(f) = S_rad(f) / U_in(f) in one overflow-free backward TMM pass.
// S_rad sums the exit volume velocity and all open side-tonehole volume velocities.
// Returns [zr, zi, hr, hi] where H_rad is a dimensionless radiated-flow transfer.
// An optional apertures array receives the exit and open-hole transfers.
export function boreTransfer(model, f, lossScale = 1, out = [0, 0, 0, 0], observer = null, apertures = null) {
 const c0 = model.c0;
 const omega = 2 * Math.PI * Math.max(0.5, f);
 const k0 = omega / c0;
 const ls = Math.max(0.05, lossScale);

 const rExit = model.exitRadius;
 const sExit = Math.PI * rExit * rExit;
 const z0Exit = RHO * c0 / sExit;
 const ka = k0 * rExit;
 const ka2 = ka * ka;

 // An open end is driven backwards from unit flow. A rigid end has
 // zero flow with arbitrary unit-normalized pressure.
 const zScale = model.inletZ0;
 let pr = model.stopped ? zScale : z0Exit * (ka2 / (4 + ka2));
 let pi = model.stopped ? 0 : z0Exit * (model.endCorrection * ka / (1 + 0.35 * ka2));
 let ur = model.stopped ? 0 : 1, ui = 0;
 const exit=model.exitPath;
 let sr = model.stopped ? 0 : exit ? exit.gain*Math.cos(k0*exit.extra) : 1;
 let si = !model.stopped && exit ? -exit.gain*Math.sin(k0*exit.extra) : 0;
 if (apertures && !model.stopped) apertures.push({hole: null, re: sr, im: si, logScale: 0});
 let logScale = 0;

 const shunt = [0, 0];
 const secs = model.sections;
 observer?.(secs.length, pr, pi, logScale, ur, ui);
 for (let i = secs.length - 1; i >= 0; i--) {
  const sec = secs[i];
  if (sec.kind === 'cyl') {
   const r = sec.r;
   const area = Math.PI * r * r;
   const z0 = RHO * c0 / area;
   const rv = Math.max(1.5, sec.rh * Math.sqrt(omega / NU));
   const invRv = 1 / (Math.SQRT2 * rv);
   const zcFrac = C_ZC * invRv;
   const zcr = z0 * (1 + zcFrac);
   const zci = -z0 * zcFrac;
   const zc2 = zcr * zcr + zci * zci || 1e-30;
   const ycr = zcr / zc2;
   const yci = -zci / zc2;

   const alpha = k0 * C_VT * invRv * ls * sec.lossMul;
   const beta = k0 * (1 + C_VT * invRv);
   const al = alpha * sec.len;
   const bl = beta * sec.len;

   // Overflow-free e^{-al}-scaled cosh and sinh: |c|, |s| <= 1 for all al >= 0.
   const em = al > 50 ? 0 : Math.exp(-al);
   const e2 = em * em;
   const cosb = Math.cos(bl);
   const sinb = Math.sin(bl);
   const cr = 0.5 * (1 + e2) * cosb;
   const ci = 0.5 * (1 - e2) * sinb;
   const shr = 0.5 * (1 - e2) * cosb;
   const shi = 0.5 * (1 + e2) * sinb;

   // Zc * sinh_s and Yc * sinh_s
   const zs_r = zcr * shr - zci * shi;
   const zs_i = zcr * shi + zci * shr;
   const ys_r = ycr * shr - yci * shi;
   const ys_i = ycr * shi + yci * shr;

   const npr = (cr * pr - ci * pi) + (zs_r * ur - zs_i * ui);
   const npi = (cr * pi + ci * pr) + (zs_r * ui + zs_i * ur);
   const nur = (ys_r * pr - ys_i * pi) + (cr * ur - ci * ui);
   const nui = (ys_r * pi + ys_i * pr) + (cr * ui + ci * ur);
   pr = npr; pi = npi;
   ur = nur; ui = nui;
   sr *= em; si *= em;
   logScale -= al;
  } else {
   const xaHalf = toneholeImpedance(sec, omega, k0, c0, ls, shunt);
   const zsr = shunt[0], zsi = shunt[1];
   // First half series impedance: p += j * xaHalf * U
   pr -= xaHalf * ui;
   pi += xaHalf * ur;

   // Shunt flow U_h = p / Z_s
   const zd = zsr * zsr + zsi * zsi || 1e-30;
   const uhr = (pr * zsr + pi * zsi) / zd;
   const uhi = (pi * zsr - pr * zsi) / zd;
   ur += uhr;
   ui += uhi;
   if (sec.open) {
    const path=sec.path;
    const cr=path ? path.gain*Math.cos(k0*path.extra) : 1;
    const ci=path ? -path.gain*Math.sin(k0*path.extra) : 0;
    const re = cr*uhr-ci*uhi;
    const im = cr*uhi+ci*uhr;
    sr += re;
    si += im;
    if (apertures) apertures.push({hole: sec.hole, re, im, logScale});
   }
   // Second half series impedance: p += j * xaHalf * U
   pr -= xaHalf * ui;
   pi += xaHalf * ur;
  }

  // Keep state magnitude well inside float64 dynamic range.
  const mag = Math.max(Math.hypot(pr, pi) / zScale, Math.hypot(ur, ui));
  if (mag > 1e6 || (mag > 0 && mag < 1e-6)) {
   const inv = 1 / mag;
   pr *= inv; pi *= inv;
   ur *= inv; ui *= inv;
   sr *= inv; si *= inv;
   logScale += Math.log(inv);
  }
  if (i > 0) observer?.(i, pr, pi, logScale, ur, ui);
 }

 // Total membrane flow splits into bore flow and compliant shunt flow.
 // The observer retains U_bore for the internal field and also receives
 // U_total at the inlet; pressure is continuous through the shunt.
 const susceptance = omega * (model.inletCompliance || 0);
 const totalUr = ur - susceptance * pi;
 const totalUi = ui + susceptance * pr;
 observer?.(0, pr, pi, logScale, ur, ui, totalUr, totalUi);
 const u2 = totalUr * totalUr + totalUi * totalUi || 1e-30;
 // Loaded Z_in = p / U_total.
 out[0] = (pr * totalUr + pi * totalUi) / u2;
 out[1] = (pi * totalUr - pr * totalUi) / u2;
 if (model.windowRadius) {
  const [resistance, reactance] = whistleWindowLoad(model, k0);
  out[0] += resistance;
  out[1] += reactance;
  // Outward window flow has the opposite sign to the bore inlet flow.
  sr -= ur;
  si -= ui;
  if (apertures) apertures.push({hole: null, window: true, re: -ur, im: -ui, logScale});
 }
 // Aperture radiation is divided by total membrane flow, so compliance
 // reduces the fraction that enters the printed bore.
 const tr_r = (sr * totalUr + si * totalUi) / u2;
 const tr_i = (si * totalUr - sr * totalUi) / u2;
 const kab = k0 * model.boreRadius;
 const radGain = kab / Math.sqrt(1 + kab * kab);
 // Multiply by j * radGain
 out[2] = -radGain * tr_i;
 out[3] = radGain * tr_r;
 if (apertures) {
  for (const aperture of apertures) {
   // Each aperture joins the same running sum at a different section.
   // Apply only the subsequent rescaling before converting to inlet flow.
   const scale = Math.exp(logScale - aperture.logScale);
   const re = aperture.re * scale, im = aperture.im * scale;
   aperture.re = -radGain * (im * totalUr - re * totalUi) / u2;
   aperture.im = radGain * (re * totalUr + im * totalUi) / u2;
  }
 }
 return out;
}

// In-place radix-2 Cooley-Tukey FFT (inverse = true computes 1/N * sum X_k e^{+j2pi kn/N}).
export function fft(re, im, inverse = false) {
 const n = re.length;
 for (let i = 1, j = 0; i < n; i++) {
  let bit = n >> 1;
  for (; j & bit; bit >>= 1) j ^= bit;
  j ^= bit;
  if (i < j) {
   let t = re[i]; re[i] = re[j]; re[j] = t;
   t = im[i]; im[i] = im[j]; im[j] = t;
  }
 }
 const sign = inverse ? 1 : -1;
 for (let len = 2; len <= n; len <<= 1) {
  const half = len >> 1;
  const ang = sign * 2 * Math.PI / len;
  const wLenR = Math.cos(ang), wLenI = Math.sin(ang);
  for (let i = 0; i < n; i += len) {
   let wr = 1, wi = 0;
   for (let j = 0; j < half; j++) {
    const uR = re[i + j], uI = im[i + j];
    const vR = re[i + j + half] * wr - im[i + j + half] * wi;
    const vI = re[i + j + half] * wi + im[i + j + half] * wr;
    re[i + j] = uR + vR;
    im[i + j] = uI + vI;
    re[i + j + half] = uR - vR;
    im[i + j + half] = uI - vI;
    const nwr = wr * wLenR - wi * wLenI;
    wi = wr * wLenI + wi * wLenR;
    wr = nwr;
   }
  }
 }
 if (inverse) {
  const inv = 1 / n;
  for (let i = 0; i < n; i++) {
   re[i] *= inv;
   im[i] *= inv;
  }
 }
}

// Compute the causal bore reflection impulse response r[n] directly from the Complex TMM.
export function boreReflection(model, {lossScale = 1, sampleRate = SIM_RATE, fftSize = FFT_SIZE} = {}) {
 const half = fftSize >> 1;
 const re = new Float64Array(fftSize);
 const im = new Float64Array(fftSize);
 const z0 = model.inletZ0;
 const zBuf = [0, 0];

 // DC bin: open pipe has near-zero resistance -> R(0) ~ -1 (slightly damped).
 re[0] = -0.96;
 im[0] = 0;

 const df = sampleRate / fftSize;
 const taperStart = Math.floor(half * 0.8);
 for (let k = 1; k <= half; k++) {
  const f = k * df;
  inputImpedance(model, f, lossScale, zBuf);
  const zr = zBuf[0], zi = zBuf[1];
  // R = (Z - Z0) / (Z + Z0)
  const nr = zr - z0, ni = zi;
  const dr = zr + z0, di = zi;
  const dd = dr * dr + di * di || 1e-30;
  let rr = (nr * dr + ni * di) / dd;
  let ri = (ni * dr - nr * di) / dd;
  // Passivity clamp |R| <= 0.996 for unconditional waveguide stability.
  const mag = Math.hypot(rr, ri);
  if (mag > 0.996) {
   const s = 0.996 / mag;
   rr *= s;
   ri *= s;
  }
  if (k > taperStart) {
   const t = (k - taperStart) / (half - taperStart);
   const w = 0.5 * (1 + Math.cos(Math.PI * t));
   rr *= w;
   ri *= w;
  }
  re[k] = rr;
  im[k] = ri;
  if (k < half) {
   re[fftSize - k] = rr;
   im[fftSize - k] = -ri;
  }
 }
 im[half] = 0;

 fft(re, im, true);

 // A shunt at the membrane has a same-sample reflection. Retain its direct
 // tap and solve the resulting algebraic wave relation in impulse playback.
 // With zero compliance, preserve the original strictly delayed response.
 const direct = model.inletCompliance
  ? Math.max(-0.996, Math.min(0.996, re[0])) : 0;
 re[0] = direct;
 const maxLag = Math.min(half - 1, Math.max(64, Math.ceil(model.totalLength * 6 / model.c0 * sampleRate) + 96));
 let peak = 0;
 for (let n = 1; n <= maxLag; n++) {
  const a = Math.abs(re[n]);
  if (a > peak) peak = a;
 }

 // Extract sparse active reflection taps preserving >99.9% of causal reflection energy.
 // Do NOT scale by sumAbs: multi-hole bores naturally have signed multi-bounce ripples
 // whose L1 norm exceeds 2 while remaining strictly passive (|R(f)| <= 0.996).
 const threshold = peak * 2e-4;
 const pairs = [];
 for (let n = 1; n <= maxLag; n++) {
  if (Math.abs(re[n]) >= threshold) pairs.push([n, re[n]]);
 }
 if (pairs.length > 420) {
  pairs.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  pairs.length = 420;
  pairs.sort((a, b) => a[0] - b[0]);
 }
 const lags = new Int32Array(pairs.length);
 const vals = new Float32Array(pairs.length);
 for (let i = 0; i < pairs.length; i++) {
  lags[i] = pairs[i][0];
  vals[i] = pairs[i][1];
 }

 return {lags, vals, direct, maxLag, sampleRate, impulse: re.subarray(0, maxLag + 1)};
}

// Find the first half-power point on a peak's flank, before a rise towards
// another mode. Conductance is a power quantity, so use half its peak value.
function whistleHalfPower(conductance, frequency, ratio, limit) {
 const half = ratio / 2;
 let previousF = frequency, previousPower = ratio;
 for (let i = 1; i <= 96; i++) {
  const f = frequency + (limit - frequency) * i / 96;
  const power = conductance(f);
  if (power <= half) {
   let above = previousF, below = f;
   for (let j = 0; j < 12; j++) {
    const middle = (above + below) / 2;
    if (conductance(middle) > half) above = middle;
    else below = middle;
   }
   return (above + below) / 2;
  }
  if (power > previousPower) break;
  previousF = f;
  previousPower = power;
 }
 return null;
}

// Evaluate the exact Complex TMM input response for visualization and synthesis.
export function analyzePhysicalImpedance(d, modes = d.modes, {
 fingering = 0,
 travel = 0,
 drone = false,
 lossScale,
 points = 240,
 calibration
} = {}) {
 const cal = readPhysicalCalibration(calibration);
 const effectiveLossScale = Number.isFinite(lossScale) ? lossScale : cal.lossScale;
 const model = buildAcousticSections(d, {fingering, travel, drone, calibration: cal});
 const z0 = model.inletZ0;
 const whistle = Boolean(model.windowRadius);
 const f0Nom = Math.max(15, modes?.[0] || d.frequency || 65);
 const fMax = Math.min(4800, Math.max(f0Nom * 12, (modes?.at(-1) || f0Nom * 8) * 1.25));
 let fMin = Math.max(2, f0Nom * 0.45);
 const zBuf = [0, 0];

 const responseAt = f => {
  inputImpedance(model, f, effectiveLossScale, zBuf);
  if (whistle) {
   // The labium applies a pressure drive. The real part of Y gives the
   // in-phase flow and thus acoustic power for that drive. |Y| includes
   // reactive flow that can mask small but distinct resonances.
   const [r, x] = zBuf;
   return Math.max(0, z0 * r / Math.max(1e-20, r * r + x * x));
  }
  return Math.hypot(zBuf[0], zBuf[1]) / z0;
 };
 const toDb = ratio => (whistle ? 10 : 20) * Math.log10(Math.max(1e-4, ratio));

 // Refine each nominal mode onto a local conductance or impedance maximum.
 const nominalModes = whistle ? (modes || []).filter(f => f <= fMax * 1.1) : modes || [];
 const estimates = nominalModes.slice(0, 8).map((fNom, modeIndex) => {
  let a, b;
  if (modeIndex === 0 && !whistle) {
   // Effective inlet compliance can move the first peak far below a nominal
   // quarter-wave estimate. Scan logarithmically and take the first physical
   // local maximum above Z0, even when a higher mode is taller.
   const lo = Math.max(2, fNom * 0.03);
   const hi = Math.min(fMax * 1.2, fNom * 1.35);
   const count = 180;
   const freqs = new Float64Array(count + 1);
   const mags = new Float64Array(count + 1);
   let best = 0;
   for (let i = 0; i <= count; i++) {
    const f = lo * (hi / lo) ** (i / count);
    freqs[i] = f;
    mags[i] = responseAt(f);
    if (mags[i] > mags[best]) best = i;
   }
   let first = -1;
   for (let i = 1; i < count; i++) {
    if (mags[i] > 1 && mags[i] >= mags[i - 1] && mags[i] >= mags[i + 1]) {
     first = i;
     break;
    }
   }
   const index = first >= 0 ? first : best;
   a = freqs[Math.max(0, index - 1)];
   b = freqs[Math.min(count, index + 1)];
  } else if (whistle) {
   // Limit search to the neighbourhood of this nominal mode. An edge of
   // the search interval or a local peak belonging to the next nominal
   // mode must not replace a missing resonance.
   const steps = 48;
   const lo = Math.max(fNom * 0.90, ((nominalModes[modeIndex - 1] ?? 0) + fNom) / 2);
   const hi = Math.min(fMax * 1.2, fNom * 1.10, ((nominalModes[modeIndex + 1] ?? Infinity) + fNom) / 2);
   const width = (hi - lo) / steps;
   const mags = Array.from({length: steps + 1}, (_, i) => responseAt(lo + i * width));
   let best = -1;
   for (let i = 1; i < steps; i++) {
    if (mags[i] > mags[i - 1] && mags[i] >= mags[i + 1]
      && (best < 0 || Math.abs(lo + i * width - fNom) < Math.abs(lo + best * width - fNom))) best = i;
   }
   if (best < 0) return null;
   a = lo + (best - 1) * width;
   b = lo + (best + 1) * width;
  } else {
   const lo = Math.max(10, fNom * 0.90);
   const hi = Math.min(fMax * 1.2, fNom * 1.10);
   let bestF = fNom, bestM = -1;
   const span = hi - lo;
   for (let i = 0; i <= 16; i++) {
    const f = lo + span * i / 16;
    const m = responseAt(f);
    if (m > bestM) { bestM = m; bestF = f; }
   }
   const step = span / 16;
   a = Math.max(lo, bestF - step);
   b = Math.min(hi, bestF + step);
  }
  // Golden-section refinement inside the selected local-peak bracket.
  const phi = 0.61803398875;
  let c = b - phi * (b - a), e = a + phi * (b - a);
  let fc = responseAt(c), fe = responseAt(e);
  for (let iter = 0; iter < 18; iter++) {
   if (fc > fe) {
    b = e; e = c; fe = fc;
    c = b - phi * (b - a); fc = responseAt(c);
   } else {
    a = c; c = e; fc = fe;
    e = a + phi * (b - a); fe = responseAt(e);
   }
  }
  const frequency = (a + b) * 0.5;
  const ratio = responseAt(frequency);
  const db = toDb(ratio);
  if (whistle) {
   const left = whistleHalfPower(responseAt, frequency, ratio, frequency * 0.75);
   const right = whistleHalfPower(responseAt, frequency, ratio, frequency * 1.25);
   const bandwidth = left !== null && right !== null ? right - left : null;
   return {
    nominal: fNom, frequency, centsShift: 1200 * Math.log2(frequency / fNom),
    ratio, db, Q: bandwidth ? frequency / bandwidth : null, bandwidth
   };
  }
  // Estimate 3 dB bandwidth around the peak for physical Q factor.
  const halfPower = ratio / Math.SQRT2;
  let df = Math.max(0.25, frequency * 0.008);
  while (df < frequency * 0.25 && responseAt(frequency + df) > halfPower) df *= 1.5;
  let loBw = 0, hiBw = df;
  for (let k = 0; k < 10; k++) {
   const mid = 0.5 * (loBw + hiBw);
   if (responseAt(frequency + mid) > halfPower) loBw = mid;
   else hiBw = mid;
  }
  const bandwidth = Math.max(0.1, 2 * hiBw);
  const Q = frequency / bandwidth;
  return {
   nominal: fNom,
   frequency,
   centsShift: 1200 * Math.log2(frequency / fNom),
   ratio,
   db,
   Q,
   bandwidth
  };
 });

 const fundamental = estimates[0] || null;
 const peaks = estimates.filter(Boolean);
 if (fundamental) fMin = Math.max(2, Math.min(fMin, fundamental.frequency * 0.65));

 // Sample smooth impedance curve for SVG plotting (ensure peaks are sampled sharply).
 const freqs = [];
 for (let i = 0; i < points; i++) {
  freqs.push(fMin + (fMax - fMin) * i / (points - 1));
 }
 for (const pk of peaks) {
  if (pk.frequency >= fMin && pk.frequency <= fMax) freqs.push(pk.frequency);
 }
 freqs.sort((a, b) => a - b);

 const curve = [];
 for (let i = 0; i < freqs.length; i++) {
  if (i > 0 && freqs[i] - freqs[i - 1] < 0.05) continue;
  const f = freqs[i];
  const ratio = responseAt(f);
  curve.push({f, ratio, db: toDb(ratio)});
 }

 // Estimate open-hole cutoff frequency when toneholes are open (Benade).
 let cutoff = null;
 if (!drone && fingering > 0 && d.holes?.length) {
  const openHoles = d.holes.slice(0, Math.min(fingering, d.holes.length)).sort((u, v) => u.s - v.s);
  const h0 = openHoles[0];
  const spacing = openHoles.length > 1
   ? Math.max(0.012, (openHoles[1].s - openHoles[0].s) / 1000)
   : Math.max(0.02, (d.L - h0.s) / 1000);
  const rh = h0.diameter * 0.0005;
  const tEff = d.p.wall / 1000 + 1.4 * rh;
  cutoff = (model.c0 / (2 * Math.PI)) * (rh / model.boreRadius) / Math.sqrt(Math.max(1e-6, spacing * tEff));
 }

 return {
  model,
  fMin,
  fMax,
  peaks,
  curve,
  cutoff,
  fundamental,
  // Embouchure/film correction moves the played limit cycle, not the passive
  // TMM peak or curve. Spatial pressure should use this sounding frequency.
  soundingFrequency: (fundamental?.frequency || (whistle && modes?.[0]) || f0Nom) * 2 ** ((whistle ? 0 : cal.pitchCents) / 1200)
 };
}

// Compute clamped thin-film membrane parameters from the actual 3D mouthpiece geometry.
function membraneParams(d) {
 try {
  const spec = mouthpieceSpec(d);
  return {
   rCup: Math.max(5, spec.cupIR || 12.5),
   rInlet: spec.innerLipIR,
   rLip: Math.max(3, spec.innerOR || 9.5),
   rTube: Math.max(2, spec.innerIR || d.p?.sa || 6.5),
   preload: Math.max(0.2, spec.rimProtrusion ?? 0.8),
   chamberGap: Math.max(1, spec.chamberGap ?? 2.2)
  };
 } catch {
  const sa = d?.p?.sa || 6.5;
  return {rInlet: sa, rCup: sa + 5.2, rLip: sa + 2.4, rTube: sa, preload: 0.8, chamberGap: 2.2};
 }
}

// Small, directly exposed film: one broad circular-membrane resonance, the
// small-aperture radiation slope, and viscoelastic high-frequency loss. These
// factors describe the printed cup and film; no harmonic-specific formants.
function filmRadiationGain(f, mem, brightness, calibration) {
 const sizeScale = 12.2 / mem.rCup;
 const tensionScale = 0.86 + 0.34 * brightness + 0.10 * Math.min(1.5, mem.preload / 0.8 - 1);
 const fFilm = Math.max(290, Math.min(1050, 440 * sizeScale * tensionScale * Math.sqrt(calibration.filmTension)));
 const r = f / fFilm;
 const resonance = 1 / Math.sqrt((1 - r * r) ** 2 + (r * calibration.filmDamping / 1.1) ** 2);
 const fHp = Math.max(75, Math.min(190, 110 * sizeScale));
 const rHp = f / fHp;
 const hp = rHp / Math.sqrt(1 + rHp * rHp);
 const lpCut = (1000 + Math.pow(brightness, 1.3) * 3100) / Math.sqrt(calibration.filmDamping);
 const lp = 1 / Math.sqrt(1 + (f / lpCut) ** 2);
 return hp * lp * (0.72 + 0.28 * resonance);
}

// Solve one periodic cycle (M = 256 samples) of a driven unilateral film valve.
// The fundamental is maintained at the measured bore resonance; upper pressure
// harmonics are iterated through the complex TMM impedance.
// Captures preloaded rim sealing (~24-40% open duty cycle) and asymmetric Bernoulli snap-shut
// against the circular mouthpiece rim, generating both rich even & odd harmonics.
// Returns single-cycle band-limited waveforms for:
//   - boreRad[M]: sound radiated from the open exit & open side toneholes (exact TMM H_rad)
//   - filmRad[M]: direct sound radiated from the stretched thin film through the cross grille
//   - opening[M]: normalized annular valve gap h(phi) in [0, 1] for breath jet gating
function solveMembraneCycle({
 f0,
 zInRe,
 zInIm,
 hRadRe,
 hRadIm,
 z0,
 maxH,
 mem,
 gamma,
 brightness,
 calibration,
 capturePressure = false,
 apertureHarmonics = null,
 filmProjection = 0
}) {
 const M = 256;
 const re = new Float64Array(M);
 const im = new Float64Array(M);
 const pBore = new Float64Array(M);
 const yMem = new Float64Array(M);
 const uFlow = new Float64Array(M);
 const opening = new Float64Array(M);

 // Real mouthpiece preload & annular area ratio from mouthpieceSpec(d).
 const preloadNorm = Math.max(0.24, Math.min(0.68, 0.34 + 0.16 * (mem.preload / 0.8)));
 const areaRatio = Math.min(1.8, Math.max(0.45, (mem.rCup * mem.rCup - mem.rLip * mem.rLip) / (mem.rTube * mem.rTube)));
 const zPeak = Math.max(1.2, Math.hypot(zInRe[1], zInIm[1]) / z0);
 // Sustained playing is a driven limit cycle: a player maintains a pressure
 // source at the selected bore resonance. Its amplitude rises with the real
 // impedance peak but saturates as the film contacts the rim. We constrain
 // only that fundamental; all overtones come from the nonlinear valve and TMM.
 const fundAmp = gamma * (0.22 + 0.75 * zPeak / (zPeak + 8));

 // Initial standing wave aligned with fundamental TMM resonance.
 for (let n = 0; n < M; n++) {
  pBore[n] = fundAmp * Math.cos(2 * Math.PI * n / M);
 }

 // First transverse mode of the free annulus. The effective wave speed
 // for thin PE is estimated at 14 m/s. Its span and tension set stiffness
 // per unit moving mass. Opening and closing have different air damping.
 const dtCycle = 1 / (M * Math.max(18, f0));
 const rimHz = 14 * Math.sqrt(calibration.filmTension) / (2 * mem.chamberGap * .001);
 const k = (2*Math.PI*rimHz)**2;
 const relaxation = calibration.filmDamping / Math.sqrt(calibration.filmTension);
 const tauOpen = relaxation * .25 * (.00095 - .00042 * brightness);
 const tauClose = relaxation * .5 * (.00022 - .00012 * brightness);
 const bernCoeff = 0.55 + 0.45 * brightness;
 const zeta = (0.62 + 0.36 * brightness) / Math.max(0.35, Math.sqrt(Math.max(0.5, zPeak / 12)));
 // Rim preload seals the thin film during ~62-72% of each cycle -> ~28-38% open duty cycle
 // (strong H2, H3, H4, H5... — both even and odd harmonics — never choked at low brightness!).
 const sealFrac = Math.min(0.56, Math.max(0.20, (0.34 + 0.22 * preloadNorm) - 0.14 * brightness - 0.04 * (areaRatio - 1)));

 // A fixed admittance reference keeps the geometry in the feedback loop. An
 // adaptive per-cycle gain would hide changes in Z_in and can pump between
 // iterations. The damping below handles the nonlinear valve/contact knee.
 const fbScale = Math.min(1.2, Math.max(0.06, 5.4 * gamma / zPeak));
 const pRe = new Float64Array(M);
 const pIm = new Float64Array(M);
 const contact = calibration.contactResponse ? new Float64Array(M) : null;
 const contactIm = contact && new Float64Array(M);
 const mix = calibration.modalRadiation;
 const radiator = mix && filmRadiator(mem, calibration, brightness);
 const transfers = radiator && Array.from({length:maxH+1},(_,h)=>h &&
  radiator.contactTransfer(h*f0,[zInRe[h]/z0,zInIm[h]/z0]));
 const coupling = calibration.feedback;
 const coupled = Boolean(coupling && mix && contact);
 const returned = new Float64Array(M);
 function contactSpectrum() {
  contact.fill(0);
  contactIm.fill(0);
  for(let n=0;n<M;n++){
   const j=(n-1)&(M-1), prev=yMem[j];
   if(prev<=0 || yMem[n]>0) continue;
   // Split the impulse between neighbouring samples at the actual crossing.
   const fraction=prev/(prev-yMem[n]);
   const impulse=(prev-yMem[n])/dtCycle*.0015*areaRatio*(.00012/dtCycle);
   contact[j]+=impulse*(1-fraction);
   contact[n]+=impulse*fraction;
  }
  fft(contact,contactIm,false);
 }
 let residual = Infinity;
 for (let iter = 0; iter < (coupled ? 48 : 14); iter++) {
  let pPeak = 0.25;
  for (let n = 0; n < M; n++) {
   pPeak = Math.max(pPeak,pBore[n]+returned[n]);
  }
  // Preload changes the open fraction and therefore the complete harmonic
  // series. Keep the measured correction dimensionless across different notes.
  // A fraction of preload follows chamber pressure even at a weak bore peak.
  const pThresh = Math.max(.02,Math.min(.85,sealFrac+calibration.sealBias)) * (.8*pPeak+.2*.63*gamma);
  let velocity = 0;
  let yCur = 0;
  let uCur = 0;
  // Two passes reduce the wrap-around transient of the relaxation state.
  for (let pass = 0; pass < 2; pass++) {
   for (let n = 0; n < M; n++) {
    // Venturi/Bernoulli suction pulls the ultra-light film back toward the rim as jet speeds up.
    const pSuction = bernCoeff * uCur * uCur;
    const valvePressure = pBore[n]+returned[n];
    const net = valvePressure - pThresh - pSuction;
    let yTarget;
    if (net > 0) {
     // Stretched thin film balloons smoothly with mild tension stiffening.
     yTarget = net / (calibration.filmTension + 0.22 * net * net);
    } else {
     // Rigid PLA/PETG rim stops inward travel abruptly (sharp unilateral slap knee).
     yTarget = net * 0.025;
    }
    // Backward Euler on y″ + k*tau*y′ + k*(y-yTarget) = 0.
    // Carry momentum through closure. The unilateral target limits inward
    // travel, while the smoothed gap below stays nonnegative.
    const tau = yTarget >= yCur ? tauOpen : tauClose;
    velocity = (velocity + dtCycle*k*(yTarget-yCur)) / (1 + dtCycle*k*(tau+dtCycle));
    yCur += dtCycle*velocity;

    const h = 0.5 * (yCur + Math.sqrt(yCur * yCur + 0.00018));
    const dp = gamma - 0.48 * valvePressure;
    const sgn = dp >= 0 ? 1 : -1;
    uCur = zeta * Math.pow(h, 0.90) * sgn * Math.sqrt(Math.abs(dp) + 1e-4);

    if (pass === 1) {
     yMem[n] = yCur;
     opening[n] = h;
     uFlow[n] = uCur;
    }
   }
  }

  let uMean = 0;
  for (let n = 0; n < M; n++) uMean += uFlow[n];
  uMean /= M;

  // Transform AC valve flow into upper-harmonic bore pressure feedback.
  re.fill(0); im.fill(0);
  for (let n = 0; n < M; n++) re[n] = uFlow[n] - uMean;
  fft(re, im, false);

  pRe.fill(0); pIm.fill(0);
  const fbMaxH = Math.min(maxH, 16);
  for (let h = 2; h <= fbMaxH; h++) {
   // The bore impedance shapes the valve's upper pressure harmonics.
   const wt = 0.46 / Math.pow(h, 0.45);
   const zr = (zInRe[h] / z0) * fbScale * wt;
   const zi = (zInIm[h] / z0) * fbScale * wt;
   const ur = re[h], ui = im[h];
   const pr = ur * zr - ui * zi;
   const pi = ur * zi + ui * zr;
   pRe[h] = pr; pIm[h] = pi;
   pRe[M - h] = pr; pIm[M - h] = -pi;
  }
  fft(pRe, pIm, true);
  let delta = 0;
  for (let n = 0; n < M; n++) {
   const driven = fundAmp * Math.cos(2 * Math.PI * n / M);
   const target = driven + Math.max(-0.65 * gamma, Math.min(0.65 * gamma, pRe[n]));
   const next = 0.55 * pBore[n] + 0.45 * target;
   delta += (next - pBore[n]) ** 2;
   pBore[n] = next;
  }
  if(coupled){
   contactSpectrum();
   // Harmonic balance. Hold the driven fundamental fixed and let the
   // pressure from every higher contact harmonic act on the next valve
   // trajectory. Keep it separate so field capture adds rear flow once.
   pRe.fill(0); pIm.fill(0);
   for(let h=2;h<=maxH;h++){
    const [r,i]=transfers[h].recoil;
    const ur=r*contact[h]-i*contactIm[h], ui=r*contactIm[h]+i*contact[h];
    const gain=coupling*mix/z0;
    pRe[h]=gain*(zInRe[h]*ur-zInIm[h]*ui);
    pIm[h]=gain*(zInRe[h]*ui+zInIm[h]*ur);
    pRe[M-h]=pRe[h]; pIm[M-h]=-pIm[h];
   }
   fft(pRe,pIm,true);
   const limit=.65*gamma;
   for(let n=0;n<M;n++){
    const step=.25*(limit*Math.tanh(pRe[n]/limit)-returned[n]);
    returned[n]+=step;
    delta+=step*step;
   }
  }
  residual = delta/M;
  if (iter >= 5 && residual < (coupled ? 1e-11 : 1e-8)) break;
 }
 // Grazing contact can alternate between two impact times. Never render
 // an arbitrary last iterate if the returned pressure failed to settle.
 if (coupled && !(residual < 1e-8)) {
  const stable = solveMembraneCycle({f0,zInRe,zInIm,hRadRe,hRadIm,z0,maxH,mem,
   gamma,brightness,calibration:{...calibration,feedback:0},capturePressure,apertureHarmonics,filmProjection});
  return {...stable,feedbackFallback:true};
 }

 // 1) Exact 3D-bore radiated waveform: P_bore_rad[h] = H_rad(h * f0) * U[h].
 const uRe = new Float64Array(M);
 const uIm = new Float64Array(M);
 let uMean = 0;
 for (let n = 0; n < M; n++) uMean += uFlow[n];
 uMean /= M;
 for (let n = 0; n < M; n++) uRe[n] = uFlow[n] - uMean;
 fft(uRe, uIm, false);

 const bRe = new Float64Array(M);
 const bIm = new Float64Array(M);
 for (let h = 1; h <= maxH; h++) {
  const hr = hRadRe[h], hi = hRadIm[h];
  // Use the complex aperture transfer itself. Its absolute magnitude and phase
  // carry bore width, bends, holes, and losses into the audible signal.
  const ur = uRe[h], ui = uIm[h];
  const pr = ur * hr - ui * hi;
  const pi = ur * hi + ui * hr;
  bRe[h] = pr; bIm[h] = pi;
  bRe[M - h] = pr; bIm[M - h] = -pi;
 }


 // 2) Direct film radiation through the open retaining ring. The film source
 // comes from its surface velocity and the same trajectory's rim contact.
 const fRe = new Float64Array(M);
 const fIm = new Float64Array(M);
 // Optional rim-contact response. The annular part of the film can keep
 // vibrating after the central valve reaches the lip. Model its lowest
 // transverse mode as a damped oscillator driven by the computed collision.
 // The effective wave speed and contact duration are estimates for thin PE.
 let oMax = 1e-6;
 for (let n = 0; n < M; n++) {
  if (opening[n] > oMax) oMax = opening[n];
 }
 for (let n = 0; n < M; n++) {
  opening[n] /= oMax;
  // 1.5 ms is a fixed conversion from dimensionless film gap velocity to
  // inlet-flow units. The cup annulus supplies the actual area dependence.
  const prev = yMem[(n - 1) & (M - 1)];
  const velocity = (yMem[n] - prev) / dtCycle;
  // A fast collision at the printed rim radiates a brief pressure impulse.
  // It is generated only by closing motion close to contact, with compliant
  // low-tension film damping it away. No separate oscillator or sample is used.
  const contactWidth = 0.008 + 0.020 * (1 - brightness);
  const impact = prev > 0 && velocity < 0
   ? -velocity * Math.exp(-Math.max(0, yMem[n]) / contactWidth)
   : 0;
  fRe[n] = (velocity + 5.5 * brightness ** 4 * impact) * 0.0015 * areaRatio;
 }
 if(contact && !coupled) contactSpectrum();
 fft(fRe, fIm, false);

 const rimQ = Math.min(4, 1.6 / calibration.filmDamping);

 if (mix) {
  pRe.set(pBore);
  pIm.fill(0);
  fft(pRe,pIm);
 }
 const mRe = new Float64Array(M);
 const mIm = new Float64Array(M);
 const apertureFlowRe = apertureHarmonics && new Float64Array(maxH + 1);
 const apertureFlowIm = apertureHarmonics && new Float64Array(maxH + 1);
 const apertureGain = radiator ? 1 + mix * (radiator.boreScale - 1) : 1;
 for (let h = 1; h <= maxH; h++) {
  const f = h * f0;
  const gFilm = filmRadiationGain(f, mem, brightness, calibration);
  let mr = fRe[h] * gFilm;
  let mi = fIm[h] * gFilm;
  let recoilRe = 0, recoilIm = 0;
  if (contact) {
   // Velocity transfer j*x/Q / (1-x²+j*x/Q), with its phase retained.
   const x = f / rimHz, a = 1 - x*x, b = x / rimQ;
   const gain = 8 * calibration.contactResponse * b / (a*a + b*b);
   mr += gain * (b*contact[h] - a*contactIm[h]);
   mi += gain * (a*contact[h] + b*contactIm[h]);
  }
  if (radiator) {
   const result = radiator.radiate(f,[bRe[h],bIm[h]],[fRe[h]*gFilm,fIm[h]*gFilm],
    contact ? [contact[h],contactIm[h]] : [0,0],[uRe[h],uIm[h]],
    [pRe[h],pIm[h]],[zInRe[h]/z0,zInIm[h]/z0],transfers[h]);
   bRe[h] += mix*(result.bore[0]-bRe[h]);
   bIm[h] += mix*(result.bore[1]-bIm[h]);
   // Add the full secondary flow once. The bounded valve forcing above
   // is internal to contact dynamics and is absent from pBore.
   const ur=result.recoil[0]*mix, ui=result.recoil[1]*mix;
   recoilRe = ur; recoilIm = ui;
   bRe[h]+=hRadRe[h]*ur-hRadIm[h]*ui;
   bIm[h]+=hRadRe[h]*ui+hRadIm[h]*ur;
   bRe[M-h]=bRe[h]; bIm[M-h]=-bIm[h];
   if(capturePressure){
    pRe[h]+=(zInRe[h]*ur-zInIm[h]*ui)/z0;
    pIm[h]+=(zInRe[h]*ui+zInIm[h]*ur)/z0;
    pRe[M-h]=pRe[h]; pIm[M-h]=-pIm[h];
   }
   mr += mix*(result.film[0]-mr);
   mi += mix*(result.film[1]-mi);
  }
  if (apertureHarmonics) {
   apertureFlowRe[h] = apertureGain * uRe[h] + recoilRe;
   apertureFlowIm[h] = apertureGain * uIm[h] + recoilIm;
  }
  mRe[h] = mr; mIm[h] = mi;
  mRe[M - h] = mr; mIm[M - h] = -mi;
 }
 if(mix && capturePressure){fft(pRe,pIm,true);pBore.set(pRe);}
 const phaseOffset = Math.atan2(uIm[1], uRe[1]) / (2 * Math.PI);
 const radiators = apertureHarmonics && radiatorSpectrum({
  f0, apertures: apertureHarmonics, flowRe: apertureFlowRe, flowIm: apertureFlowIm,
  boreRe: bRe, boreIm: bIm, filmRe: mRe, filmIm: mIm, filmProjection, phaseOffset
 });
 fft(bRe, bIm, true);
 fft(mRe, mIm, true);

 // Both sources retain the same flow reference. Align cycles on the phase of
 // the fundamental valve flow before interpolating soft and full pressure.
 const shift = src => {
  const out = new Float32Array(M);
  for (let n = 0; n < M; n++) {
   let x = n - phaseOffset * M;
   x = ((x % M) + M) % M;
   const i0 = Math.floor(x), i1 = (i0 + 1) & (M - 1);
   out[n] = src[i0] + (src[i1] - src[i0]) * (x - i0);
  }
  return out;
 };

 return {
  boreRad: shift(bRe),
  filmRad: shift(mRe),
  opening: shift(opening),
  ...(radiators ? {radiators} : {}),
  ...(capturePressure ? {pressure: shift(pBore)} : {})
 };
}

function solveSustainedCycles(d, model, f0, {
 brightness, calibration, lossScale, sampleRate, capturePressure = false, captureRadiators = false
}) {
 const mem = membraneParams(d);
 const z0 = model.inletZ0;
 const maxFreq = Math.min(sampleRate * 0.42, 9500);
 const maxH = Math.max(4, Math.min(124, Math.floor(maxFreq / Math.max(18, f0))));

 // Evaluate input impedance and aperture radiation at the production harmonics.
 const zInRe = new Float64Array(maxH + 1);
 const zInIm = new Float64Array(maxH + 1);
 const hRadRe = new Float64Array(maxH + 1);
 const hRadIm = new Float64Array(maxH + 1);
 const apertureHarmonics = captureRadiators ? new Array(maxH + 1) : null;
 const tBuf = [0, 0, 0, 0];
 for (let h = 1; h <= maxH; h++) {
  const apertures = apertureHarmonics ? [] : null;
  boreTransfer(model, h * f0, lossScale, tBuf, null, apertures);
  if (apertures) apertureHarmonics[h] = apertures;
  zInRe[h] = tBuf[0];
  zInIm[h] = tBuf[1];
  hRadRe[h] = tBuf[2];
  hRadIm[h] = tBuf[3];
 }

 const bright = Math.max(0, Math.min(1, brightness));
 const filmProjection = (0.18 + 0.45 * bright) * calibration.emissionBalance;
 const settings = {f0, zInRe, zInIm, hRadRe, hRadIm, z0, maxH, mem, calibration, capturePressure};
 // Playback interpolates onset and release through the soft state. The
 // stationary diagnostic only needs the full-pressure state.
 const softCycle = captureRadiators ? null : solveMembraneCycle({
  ...settings, gamma: 0.44 + 0.12 * bright, brightness: Math.max(0.08, bright * 0.40)
 });
 const fullCycle = solveMembraneCycle({
  ...settings, gamma: 0.64 + 0.34 * bright, brightness: bright, apertureHarmonics, filmProjection
 });
 return {bright, filmProjection, softCycle, fullCycle};
}

// Harmonic RMS at the synthesis listener in common model units, from the
// stationary full-pressure cycle of the melodic voice before playback gain.
export function analyzePhysicalRadiators(d, modes, {
 fingering = 0, travel = 0, brightness = 0.55, sampleRate = 44100,
 lossScale, calibration, playingFrequencyHz
} = {}) {
 if (d.p.whistle) throw Error(t("Source comparison is available for the membrane head."));
 if (!Number.isInteger(fingering) || fingering < 0 || fingering > (d.holes?.length ?? 0)) throw Error(t("Unknown fingering."));
 if (!Number.isFinite(travel) || travel < 0 || travel > (d.slider?.travel ?? 0)) throw Error(t("The slider position is outside its calculated travel."));
 const cal = readPhysicalCalibration(calibration);
 const effectiveLossScale = Number.isFinite(lossScale) ? lossScale : cal.lossScale;
 const nominal = modes ?? (d.slider ? sliderModes(d, travel) : d.fingerings?.[fingering]?.modes ?? d.modes);
 const analysis = analyzePhysicalImpedance(d, nominal, {
  fingering, travel, lossScale: effectiveLossScale, calibration: cal, points: 2
 });
 const f0 = Number.isFinite(playingFrequencyHz) && playingFrequencyHz > 0 ? playingFrequencyHz : analysis.soundingFrequency;
 const {fullCycle} = solveSustainedCycles(d, analysis.model, f0, {
  brightness, calibration: cal, lossScale: effectiveLossScale, sampleRate, captureRadiators: true
 });
 return {
  ...fullCycle.radiators,
  bendSource: analysis.model.bend3dSource,
  feedbackFallback: Boolean(fullCycle.feedbackFallback)
 };
}

// Synthesize one note using the segmented Complex TMM (input impedance Z_in + open-aperture
// radiation transfer H_rad) coupled to a unilateral blown-open thin-film membrane model sized
// from mouthpieceSpec(d), or direct causal bore impulse response in 'impulse' mode.
export function synthesizePhysical(d, modes, {
 duration = 1.6,
 brightness = 0.55,
 breath = 0.12,
 volume = 0.25,
 sampleRate = 44100,
 fingering = 0,
 travel = 0,
 drone = false,
 lossScale,
 excitation = 'sustain',
 bipolarProbe = false,
 playingFrequencyHz,
 seed: initialSeed = 12345678,
 calibration,
 onField
} = {}) {
 const cal = readPhysicalCalibration(calibration);
 const effectiveLossScale = Number.isFinite(lossScale) ? lossScale : cal.lossScale;
 const analysis = analyzePhysicalImpedance(d, modes, {
  fingering,
  travel,
  drone,
  lossScale: effectiveLossScale,
  points: 64,
  calibration: cal
 });
 const {model, fundamental} = analysis;
 const f0 = excitation === 'sustain' && Number.isFinite(playingFrequencyHz) && playingFrequencyHz > 0
  ? playingFrequencyHz : analysis.soundingFrequency;
 const q1 = fundamental?.Q || 12;

 if (model.windowRadius && excitation !== 'impulse') {
  const transfer = f => {
   const [zr, zi, hr, hi] = boreTransfer(model, f, effectiveLossScale);
   const gain = model.inletZ0 / Math.max(1e-20, zr * zr + zi * zi);
   const [resistance, reactance] = whistleWindowLoad(model, 2 * Math.PI * f / model.c0);
   const boreZr = zr - resistance, boreZi = zi - reactance;
   return {
    radiation: [gain * (hr * zr + hi * zi), gain * (hi * zr - hr * zi)],
    pressure: [gain * (boreZr * zr + boreZi * zi), gain * (boreZi * zr - boreZr * zi)]
   };
  };
  return synthesizeWhistle(d, f0, q1, transfer, {
   duration, brightness, breath, volume, sampleRate, seed: initialSeed,
   onTrace: onField && (trace => onField({...trace, model, lossScale: effectiveLossScale, f0, sampleRate,
    drone, travel, fingering, volume, excitation}))
  });
 }

 let seed = initialSeed >>> 0;
 const nextNoise = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2147483648 - 1;
 };

 const outLen = Math.max(1, Math.floor(duration * sampleRate));
 const out = new Float32Array(outLen);

 if (excitation === 'impulse') {
  // Direct causal acoustic impulse response of the exact 3D bore geometry.
  const simRate = SIM_RATE;
  const refl = boreReflection(model, {lossScale: effectiveLossScale, sampleRate: simRate, fftSize: FFT_SIZE});
  const {lags, vals, direct, maxLag} = refl;
  const tapCount = lags.length;
  const nSim = Math.max(1, Math.floor(duration * simRate));
  const raw = new Float32Array(nSim);
  const impulsePressure = onField ? new Float32Array(nSim) : null;
  let bufLen = 1;
  while (bufLen <= maxLag + 4) bufLen <<= 1;
  const bufMask = bufLen - 1;
  const pPlusHist = new Float32Array(bufLen);
  const pulseSamples = Math.max(4, Math.round(simRate * 0.0028));
  const lpA = Math.exp(-2 * Math.PI * (650 + brightness * 1600) / simRate);
  let lpState = 0, lpNoise = 0;

  for (let n = 0; n < nSim; n++) {
   let delayed = 0;
   for (let k = 0; k < tapCount; k++) {
    delayed += vals[k] * pPlusHist[(n - lags[k]) & bufMask];
   }
   let uIn = 0;
   if (n < pulseSamples) {
    const ph = Math.PI * n / pulseSamples;
    // The silent diagnostic excites a short push and pull with zero net
    // volume. Both lobes propagate through the same calculated response.
    uIn = Math.sin(ph) ** 2 * (bipolarProbe ? Math.sin(2 * ph) : 1);
   }
   lpNoise = 0.86 * lpNoise + 0.14 * nextNoise();
   const pp = Math.max(-4, Math.min(4, (delayed + uIn) / (1 - direct)));
   const pm = delayed + direct * pp;
   pPlusHist[n & bufMask] = pp;
   const pBore = pp + pm;
   if (impulsePressure) impulsePressure[n] = pBore;
   lpState = lpA * lpState + (1 - lpA) * pBore;
   const noiseEnv = Math.exp(-26 * (n / simRate));
   raw[n] = lpState + breath * 0.06 * noiseEnv * lpNoise;
  }

  let maxAbs = 0;
  for (let i = 0; i < nSim; i++) {
   const a = Math.abs(raw[i]);
   if (a > maxAbs) maxAbs = a;
  }
  const scale = maxAbs > 1e-6 ? 0.85 / maxAbs : 0;
  const ratio = (nSim - 1) / Math.max(1, outLen - 1);
  const fadeOut = Math.max(1, Math.floor(0.02 * sampleRate));
  for (let i = 0; i < outLen; i++) {
   const pos = i * ratio;
   const idx = Math.floor(pos);
   const frac = pos - idx;
   const s1 = raw[Math.min(nSim - 1, idx)];
   const s2 = raw[Math.min(nSim - 1, idx + 1)];
   let y = Math.tanh((s1 + (s2 - s1) * frac) * scale) * volume * 0.92;
   if (i >= outLen - fadeOut) y *= (outLen - 1 - i) / fadeOut;
   out[i] = y;
  }
  onField?.({model, lossScale: effectiveLossScale, f0, sampleRate, drone, travel, fingering, volume,
   excitation, bipolarProbe, impulsePressure, impulseRate: simRate});
  return out;
 }

 // --- SUSTAINED THIN-FILM MEMBRANOPHONE SYNTHESIS (FULL SAMPLE RATE, ALIAS-FREE) ---
 const {bright, filmProjection, softCycle, fullCycle} = solveSustainedCycles(d, model, f0, {
  brightness, calibration: cal, lossScale: effectiveLossScale, sampleRate,
  capturePressure: !!onField
 });

 const M = 256;
 const mMask = M - 1;
 const sampleTable = (tbl, ph) => {
  const x = ph * M;
  const i0 = Math.floor(x) & mMask;
  const i1 = (i0 + 1) & mMask;
  const f = x - Math.floor(x);
  return tbl[i0] + (tbl[i1] - tbl[i0]) * f;
 };

 // Attack & release timing calibrated to real bore Q (high-Q/long bores speak slightly slower).
 const rise = Math.min(0.09, Math.max(0.022, 0.024 + (q1 / Math.max(25, f0)) * 0.06));
 const attackS = Math.min(duration*.4, rise + cal.modalRadiation*.075);
 // Q/(pi*f) is the pressure relaxation time of the selected bore mode.
 // The small initial detuning and the slower growth of contact harmonics
 // approximate the settling of the blown valve. The steady pitch is unchanged.
 const settle = Math.max(.045,Math.min(.16,q1/(Math.PI*f0)));
 const releaseS = Math.min(duration*.35, .19+.24*settle);
 const releaseAt = Math.max(attackS + 0.02, duration - releaseS);

 // Valve-gated thin-film air turbulence bandpass filter (~1.4-3.0 kHz, soft Q).
 const bpF = Math.min(sampleRate * 0.28, 1250 + bright * 1850);
 const bpW = 2 * Math.PI * bpF / sampleRate;
 const bpQ = 0.85;
 const bpAlpha = Math.sin(bpW) / (2 * bpQ);
 const bpB0 = bpAlpha / (1 + bpAlpha);
 const bpA1 = (-2 * Math.cos(bpW)) / (1 + bpAlpha);
 const bpA2 = (1 - bpAlpha) / (1 + bpAlpha);
 let bx1 = 0, bx2 = 0, by1 = 0, by2 = 0;

 // Gentle human-breath pressure drift (~5.5 Hz) for organic micro-dynamics without FM grain.
 const driftA = Math.exp(-2 * Math.PI * 5.5 / sampleRate);
 const driftB = 1 - driftA;
 let drift = 0;
 // Unit-variance pressure fluctuations independent of sample rate.
 const driftScale = Math.sqrt(3*(1+driftA)/driftB);

 // High-frequency anti-grit smoothing well above the main thin-film buzz band.
 const warmCut = Math.min(sampleRate * 0.40, 5600 + bright * 5200);
 const warmA = Math.exp(-2 * Math.PI * warmCut / sampleRate);
 let warmY = 0;

 let phase = 0;
 let phaseCycles = 0;
 const phaseTrace = onField ? new Float32Array(outLen) : null;
 const envelopeTrace = onField ? new Float32Array(outLen) : null;
 const dynamicsTrace = onField ? new Float32Array(outLen) : null;
 const fadeIn = Math.max(1, Math.floor(0.005 * sampleRate));
 const fadeOut = Math.max(1, Math.floor(0.022 * sampleRate));
 // One shared, compressive listening-level calibration after coherent source
 // addition. It preserves level changes between designs without letting a
 // small fundamental or unusually efficient open hole dominate playback.
 let sumSq = 0;
 for (let n = 0; n < M; n++) {
  const s = fullCycle.boreRad[n] + filmProjection * fullCycle.filmRad[n];
  sumSq += s * s;
 }
 const sharedRms = Math.sqrt(sumSq / M);
 const levelGain = Math.min(2.2, Math.max(0.45, Math.sqrt(0.08 / Math.max(0.008, sharedRms))));
 const outGain = volume * 3.0 * levelGain;

 for (let i = 0; i < outLen; i++) {
  const t = i / sampleRate;
  const wn = nextNoise();
  drift = driftA * drift + driftB * wn;

  // Smooth chamber pressure envelope.
  let env = 1;
  if (t < attackS) {
   const u = t / attackS;
   env = u * u * (3 - 2 * u);
  } else if (t > releaseAt) {
   const tr = t - releaseAt;
   const u = Math.max(0, 1 - tr / releaseS);
   // Contact dies away quickly once the blowing pressure falls.
   env = (u * u * (3 - 2 * u)) ** 2;
  }

  // Breath and the initial pressure transient perturb the common phase.
  const vibDepth = 0.0014 * Math.min(1, Math.max(0, (t - 0.16) / 0.26)) * env;
  const vib = vibDepth * Math.sin(2 * Math.PI * 4.7 * t);
  const settling = Math.exp(-t/settle);
  const attackPull = .026 * settling;
  const breathPull = drift * (0.0005 + breath * 0.0012);
  const fluctuation = cal.modalRadiation * Math.tanh(drift * driftScale);
  const fInst = f0 * (1 + vib*(1-cal.modalRadiation*.8) + attackPull + breathPull
   + fluctuation*(.0015+.013*breath));
  phaseCycles += fInst / sampleRate;
  phase = phaseCycles - Math.floor(phaseCycles);

  // Morph smoothly between soft closed-like film pulse and full buzzing membrane equilibrium.
  const dyn = Math.max(0, Math.min(1, Math.pow(env, 0.72) * (1 - .32*settling + drift * 0.14 - .048*cal.modalRadiation + .047*fluctuation)));
  if (phaseTrace) phaseTrace[i] = phaseCycles;
  if (dynamicsTrace) dynamicsTrace[i] = dyn;
  const bSig = sampleTable(softCycle.boreRad, phase) * (1 - dyn) + sampleTable(fullCycle.boreRad, phase) * dyn;
  const fSig = sampleTable(softCycle.filmRad, phase) * (1 - dyn) + sampleTable(fullCycle.filmRad, phase) * dyn;
  const hOpen = sampleTable(softCycle.opening, phase) * (1 - dyn) + sampleTable(fullCycle.opening, phase) * dyn;

  // Valve-gated turbulent air puff (only when the annular film slit is actually open!).
  const bpOut = bpB0 * (wn - bx2) - bpA1 * by1 - bpA2 * by2;
  bx2 = bx1; bx1 = wn;
  by2 = by1; by1 = bpOut;
  const attackAir = 1 + 1.4 * Math.exp(-t / 0.032);
  const airJet = breath * 0.20 * env * (0.14 + 0.86 * hOpen) * attackAir * bpOut;

  // Subtle amplitude micro-shimmer from stretched film turbulence.
  const shim = 1 + drift * (0.04 + 0.07 * breath) + .045*fluctuation;
  const combined = (bSig + filmProjection * fSig) * env * shim + airJet;

  warmY = warmA * warmY + (1 - warmA) * combined;
  let y = Math.tanh(warmY * 0.78) * outGain;
  let fade = 1;
  if (i < fadeIn) fade *= i / fadeIn;
  if (i >= outLen - fadeOut) fade *= (outLen - 1 - i) / fadeOut;
  y *= fade;
  if (envelopeTrace) envelopeTrace[i] = env * shim * fade;
  out[i] = y;
 }

 // Volume applies to the complete acoustic sum. A single whole-clip trim only
 // engages for unusually efficient designs or large user volume settings.
 let peak = 0;
 for (let i = 0; i < outLen; i++) peak = Math.max(peak, Math.abs(out[i]));
 if (peak > 0.98) {
  const trim = 0.98 / peak;
  for (let i = 0; i < outLen; i++) out[i] *= trim;
 }
 onField?.({model, lossScale: effectiveLossScale, f0, sampleRate, drone, travel, fingering, volume,
  feedbackFallback: Boolean(softCycle.feedbackFallback || fullCycle.feedbackFallback),
  excitation, softPressure: softCycle.pressure, fullPressure: fullCycle.pressure,
  softOpening: softCycle.opening, fullOpening: fullCycle.opening,
  phase: phaseTrace, envelope: envelopeTrace, dynamics: dynamicsTrace});
 return out;
}

export function mixPhysicalVoices(d, modes, droneModes, settings = {}) {
 const main = synthesizePhysical(d, modes, {...settings, drone: false});
 if (!droneModes?.length || !d.drone || !(settings.droneLevel > 0)) return main;
 const other = synthesizePhysical(d, droneModes, {
  ...settings,
  drone: true,
  fingering: 0,
  travel: 0,
  seed: 324987123
 });
 const level = Math.max(0, Math.min(1, settings.droneLevel));
 for (let i = 0; i < main.length; i++) {
  main[i] = (main[i] + other[i] * level) / (1 + level);
 }
 return main;
}
