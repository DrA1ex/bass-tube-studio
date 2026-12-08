import {shapedPathExtra} from './fdm.js';

// Approximate linear acoustic losses for rigid circular air columns.
// SI units inside this module; geometry is in millimetres. This is not a
// nonlinear membrane or jet model and does not predict absolute sound pressure.
const NU = 1.5e-5;
const PR = 0.71;
const GAMMA = 1.4;

export function modalProperties(d, modes, {fingering = 0, travel = 0, drone = false, lossScale = 1} = {}) {
 const p = d.p;
 const L = drone ? d.drone.L : d.L;
 const slider = drone ? null : d.slider;
 const whistle = p.whistle;
 let path = L + (whistle?.neck ?? 0);
 let exit = p.a;
 let stopped = Boolean(whistle && p.termination === 'stopped');
 let small = 0;
 let smallRadius = p.a;
 let sliderTaper = 0;
 let sliderTaperInverse = 0;
 let shapePath = L;

 if (!drone && fingering > 0 && d.holes.length) {
  const openCount = Math.min(fingering, d.holes.length);
  let h = d.holes[0];
  for (let i = 1; i < openCount; i++) {
   if (d.holes[i].s < h.s) h = d.holes[i];
  }
  path = Math.min(L, h.s + (p.wall + 0.6 * h.diameter / 2) * (p.a / (h.diameter / 2)) ** 2)
   + (whistle?.neck ?? 0);
  exit = h.diameter / 2;
  stopped = false;
  shapePath = h.s;
 }

 if (slider) {
  smallRadius = slider.inner;
  if (slider.returns?.length) {
   const legs = 2 * slider.returns.length;
   path = L + legs * travel;
   small = legs * (slider.tenon + slider.web);
   sliderTaper = legs * slider.taper;
   sliderTaperInverse = Math.log(p.a / smallRadius) / (p.a - smallRadius);
   shapePath = path;
  } else {
   path = L + travel + slider.flange;
   small = slider.tenon + slider.flange;
   exit = slider.inner;
  }
 }

 const seat = Math.min(p.seatLength + (whistle?.neck ?? 0), path);
 const transition = Math.min(p.transitionResolved, Math.max(0, path - seat));
 const rest = Math.max(0, path - seat - transition - small - sliderTaper);
 const taperInverse = Math.abs(p.a - p.sa) < 1e-8 ? 1 / p.a : Math.log(p.a / p.sa) / (p.a - p.sa);
 const invRadius = 1000 * (seat / p.sa + transition * taperInverse + rest / p.a
  + small / smallRadius + sliderTaper * sliderTaperInverse) / Math.max(path, 1);
 const shapeInverse = 1000 * shapedPathExtra(d, {drone, path: shapePath}) / p.a / Math.max(path, 1);
 const acousticLength = Math.max(0.001, path / 1000);

 return modes.map(f => {
  const omega = 2 * Math.PI * f;
  const k = omega / p.speed;
  // Kirchhoff thin-boundary-layer approximation; radiation resistance and
  // inertance of a small unflanged open aperture. Clamp ka at the low-ka
  // approximation limit rather than extrapolate it to arbitrarily high modes.
  const viscothermal = Math.sqrt(NU * omega / 2) * (1 + (GAMMA - 1) / Math.sqrt(PR)) * invRadius;
  const ka = Math.min(1, k * exit / 1000);
  const r = ka * ka / 4;
  const x = 0.6 * ka;
  const reflection = Math.sqrt(((r - 1) ** 2 + x * x) / ((r + 1) ** 2 + x * x));
  const exitLoss = stopped ? 0 : -Math.log(Math.max(0.05, reflection));
  const mouthKa = whistle ? Math.min(1, k * Math.sqrt(whistle.width * whistle.window / Math.PI) / 1000) : 0;
  const mouthLoss = mouthKa ** 2 / 2;
  const radiation = (exitLoss + mouthLoss) * p.speed / (2 * acousticLength);
  const shapeLoss = Math.sqrt(NU * omega / 2) * (1 + (GAMMA - 1) / Math.sqrt(PR)) * shapeInverse;
  const damping = Math.max(0.01, (viscothermal + shapeLoss + radiation) * Math.max(0.05, lossScale));
  const driveGain = (viscothermal + radiation) / (viscothermal + shapeLoss + radiation);
  return {
   frequency: f,
   Q: omega / (2 * damping),
   bandwidth: damping / Math.PI,
   decay: damping,
   viscothermal: viscothermal + shapeLoss,
   radiation,
   shapeLoss,
   driveGain
  };
 });
}

export function modeWeights(modes, brightness = 0.55, properties = null) {
 const q0 = properties?.[0]?.Q || 1;
 return modes.map((_, i) =>
  Math.exp(-i * (1.55 - brightness * 1.35)) / (1 + i * 0.25)
  * (properties ? Math.min(1.5, Math.sqrt(properties[i].Q / q0)) : 1)
 );
}
