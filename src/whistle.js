import {t} from './i18n.js';
// Passive voicing and head dimensions adapted from Bass_Tube_Generator
// (MIT): bass_tube/whistle/{params,axial_head,acoustics,planning}.py.
export const whistleDefaults = Object.freeze({
 source: 'membrane',
 termination: 'open',
 whistleTermination: 'open',
 whistleHead: 'side',
 whistleCover: 'separate',
 whistlePressure: 200,
 whistleFlue: 0,
 whistleWidth: 0,
 whistleWindway: 0,
 whistleWindow: 0,
 whistleEdge: 0.3,
 whistleOffset: 0,
 whistleAzimuth: 0,
 whistleClearance: 0.43,
 whistleMouthCorrection: 0
});

export const whistleLimits = {
 whistlePressure: [50, 1500],
 whistleFlue: [0, 4],
 whistleWidth: [0, 20],
 whistleWindway: [0, 25],
 whistleWindow: [0, 45],
 whistleEdge: [0.25, 1],
 whistleOffset: [-2, 2],
 whistleAzimuth: [0, 359],
 whistleClearance: [0.15, 1.5],
 whistleMouthCorrection: [0, 100]
};

export const whistleResumeKeys = ['sliderSteps', 'droneNote', 'count', 'countFromFold', 'placementResolved', 'resolvedCount', 'foldOffsets'];
export const whistleEnabled = p => p.source === 'whistle';
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
const lidSizes = [0.6, 0.8, 1, 1.3, 1.6, 2, 2.5];
const velocity = pressure => 0.8 * Math.sqrt(2 * pressure / 1.2);

function jetResistance(h, flue = h.flue) {
 const diameter = 2 * h.width * flue / (h.width + flue);
 // Approximate entrance contraction plus rectangular windway friction.
 return 1 / 0.8 ** 2 + 0.04 * h.windway / diameter;
}

export function whistleJetSpeed(h, pressure, flue = h.flue) {
 return Math.sqrt(2 * pressure / (1.2 * jetResistance(h, flue)));
}

export function validateWhistle(p) {
 if (!['membrane', 'whistle'].includes(p.source)) throw Error(t("Unknown sound source."));
 if (![p.termination, p.whistleTermination].every(value => ['open', 'stopped'].includes(value))) {
  throw Error(t("Unknown outlet type."));
 }
 if (!['side', 'axial'].includes(p.whistleHead)) throw Error(t("Unknown whistle head."));
 if (!['separate', 'integrated'].includes(p.whistleCover)) throw Error(t("Unknown whistle cover type."));
 if (!whistleEnabled(p)) {
  if (p.termination !== 'open') throw Error(t("The stopped outlet is available for the whistle source."));
  return;
 }
 if (p.sliderSteps || p.droneNote) {
  throw Error(t("Turn off the slider and drone to use the whistle."));
 }
}

export function whistleSpec(p, frequency) {
 const axial = p.whistleHead === 'axial';
 const speed = velocity(p.whistlePressure);
 const window = p.whistleWindow || clamp(Math.round(speed * 2000 / (11 * frequency)) / 2, 6, 36);
 const flue = p.whistleFlue || clamp(Math.round(window / 1.2) / 10, 0.6, 2.5);
 const windway = p.whistleWindway || (axial ? 4 : 12);
 const edge = p.whistleEdge;
 const bore = p.sa;
 const wall = 2;
 const socketIR = (p.seatResolved + p.whistleClearance) / 2;
 const socketOR = socketIR + wall;
 const socketDepth = p.seatLength;
 const shaft = 9;
 const fitWidth = axial ? 2 * Math.sqrt(Math.max(0, shaft ** 2 - bore ** 2)) : 2 * (socketOR - wall) - 0.5;
 const width = p.whistleWidth || Math.min(axial ? 9 : 12, Math.floor(fitWidth * 2) / 2);
 const offset = p.whistleOffset;
 const slope = Math.tan(25 * Math.PI / 180);
 if (window < 2 || width < 2 || windway < 2) throw Error(t("Windway width, windway length, and window length must each be at least 2 mm."));
 if (edge > flue) throw Error(t("The labium edge must be thinner than the windway slit."));
 if (width > fitWidth || flue >= bore) throw Error(t("The windway does not fit in the head. Reduce its size or change the socket diameter."));
 const common = {axial, window, flue, windway, width, edge, offset, bore, wall, socketIR, socketOR, socketDepth, slope};
 if (axial) {
  const edgeCenter = bore + offset;
  const edgeInner = edgeCenter - edge / 2, edgeOuter = edgeCenter + edge / 2;
  const bevelRun = (socketOR + 1 - edgeOuter) / slope;
  const chamber = Math.max(12, bevelRun + 1);
  const windowTop = chamber + window;
  const shaftBottom = windowTop + windway;
  const coneStart = windowTop + 1.5;
  const beltStart = coneStart + 16.72 - socketOR;
  const cupCone = beltStart + 3.2;
  const cupRim = cupCone + 9.5;
  const top = cupRim + 1.5;
  const roofApex = cupRim - 2.5, roofStart = roofApex - shaft;
  if (edgeInner < bore - 0.2 || edgeInner >= bore || edgeOuter <= bore - flue || edgeOuter > socketOR - 1) {
   throw Error(t("The axial head's labium must rest on the wall and intersect the slit."));
  }
  if (socketOR >= 16.72 || roofStart < shaftBottom + 0.5) {
   throw Error(t("The axial head shaft is too short. Reduce the windway length or socket diameter."));
  }
  return {...common, neck: chamber, chamber, edgeCenter, edgeInner, edgeOuter, bevelBottom: chamber - bevelRun,
   windowTop, shaft, shaftBottom, coneStart, beltStart, cupCone, cupRim, top, roofApex, roofStart, radius: 17.7,
   azimuth: p.whistleAzimuth * Math.PI / 180, edgePoint: [edgeCenter, 0, chamber]};
 }
 const chamber = 12;
 const lidDepth = Math.max(flue, ...lidSizes);
 const top = chamber + lidDepth + 2;
 const edgeCenter = chamber + flue / 2 + offset;
 const edgeLow = edgeCenter - edge / 2, edgeHigh = edgeCenter + edge / 2;
 const start = -window / 2, end = window / 2;
 const inlet = start - windway;
 const bladeBack = end + (top - edgeHigh) / slope;
 if (inlet > -socketOR || edgeHigh >= top || edgeLow <= chamber - wall || Math.abs(offset) >= (flue + edge) / 2) {
  throw Error(t("Check the side head's windway length and labium offset."));
 }
 return {...common, cover: p.whistleCover, neck: edgeCenter, chamber, lidDepth, top, edgeCenter, edgeLow, edgeHigh, start, end, inlet, bladeBack,
  edgePoint: [end, 0, edgeCenter], lids: [...new Set([flue, ...lidSizes])].sort((a, b) => a - b)};
}

export function whistleReport(p, frequency) {
 const h = p.whistle;
 const speed = whistleJetSpeed(h, p.whistlePressure);
 const theta = speed * 1000 / (frequency * h.window);
 const pressureFor = theta => 1.2 / 2 * jetResistance(h) * (theta * frequency * h.window / 1000) ** 2;
 const flowFor = flue => whistleJetSpeed(h, p.whistlePressure, flue) * h.width * flue * 0.06;
 const warnings = [];
 if (theta < 7 || theta > 17) warnings.push(t("The selected pressure is outside the modeled jet range for the fundamental mode."));
 if (h.window / h.flue > 15) warnings.push(t("The window is more than 15 slit heights long. The jet may weaken before it reaches the edge."));
 if (h.window > 3 * h.bore) warnings.push(t("The window is longer than 1.5 bore diameters. Coupling between the jet and bore may weaken."));
 const lids = (h.lids ?? []).map(flue => ({
  flue,
  flow: flowFor(flue),
  ratio: h.window / flue,
  intersects: Math.abs(h.edgeCenter - h.chamber - flue / 2) < (flue + h.edge) / 2
 }));
 return {
  theta, pressure: p.whistlePressure, workingPressure: [pressureFor(7), pressureFor(17)],
  flow: flowFor(h.flue), ratio: h.window / h.flue, warnings, lids
 };
}

export function whistleEndCorrection(p) {
 return p.termination === 'stopped' ? 0 : p.endCorrection * p.a;
}

// The unwrapped phase starts at the termination and advances through each
// cylinder. At each area step the pressure/volume-flow pair is rescaled
// within its quadrant, so low-frequency roots cannot be skipped.
function phaseStep(phase, from, to) {
 const periods = Math.floor(phase / Math.PI);
 const local = phase - periods * Math.PI;
 return periods * Math.PI + Math.atan2(from * Math.sin(local), to * Math.cos(local));
}

function whistlePhase(p, k, rest) {
 let phase = (p.termination === 'stopped' ? 0 : Math.PI / 2) + k * (rest + whistleEndCorrection(p));
 let previousArea = p.a ** 2;
 if (p.transitionResolved) {
  for (let i = 63; i >= 0; i--) {
   const area = (p.sa + (p.a - p.sa) * (i + 0.5) / 64) ** 2;
   phase = phaseStep(phase, previousArea, area) + k * p.transitionResolved / 64;
   previousArea = area;
  }
 }
 return phaseStep(phase, previousArea, p.sa ** 2) + k * (p.seatLength + p.whistle.neck)
  + Math.atan(k * p.whistleMouthCorrection);
}

const firstPhase = p => (p.termination === 'stopped' ? 0.5 : 1.5) * Math.PI;

export function whistleResponse(p, length, frequency) {
 const k = 2 * Math.PI * frequency / (p.speed * 1000);
 return Math.sin(firstPhase(p) - whistlePhase(p, k, length - p.joint));
}

export function whistleLengthAt(p, frequency) {
 const k = 2 * Math.PI * frequency / (p.speed * 1000);
 const target = firstPhase(p);
 if (whistlePhase(p, k, 0) >= target) throw Error(t("The head and socket are longer than the air path for the selected note."));
 let lo = 0, hi = Math.PI / k;
 for (let i = 0; i < 44; i++) {
  const mid = (lo + hi) / 2;
  if (whistlePhase(p, k, mid) < target) lo = mid; else hi = mid;
 }
 return p.joint + (lo + hi) / 2;
}

export function whistleModes(p, length, count) {
 const rest = length - p.joint;
 if (rest < 0) return [];
 const estimate = Math.PI / (length + p.whistle.neck + p.whistleMouthCorrection + whistleEndCorrection(p));
 let lo = 0, hi = estimate;
 const roots = [];
 for (let n = 0; n < count; n++) {
  const target = firstPhase(p) + n * Math.PI;
  while (whistlePhase(p, hi, rest) < target) hi *= 2;
  for (let i = 0; i < 42; i++) {
   const mid = (lo + hi) / 2;
   if (whistlePhase(p, mid, rest) < target) lo = mid; else hi = mid;
  }
  roots.push((lo + hi) / 2 * p.speed * 1000 / (2 * Math.PI));
  hi += estimate;
 }
 return roots;
}
