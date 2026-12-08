import {boreTransfer} from './physical-audio.js';

// Trace the same 1D TMM as the sound model, splitting uniform cylinders only
// to obtain enough spatial samples. Splitting a cylinder preserves its matrix.
export function spatialPressure(model, frequency, lossScale = 1, samples = 160) {
 const original = model.sections;
 const total = original.reduce((sum, section) => sum + (section.kind === 'cyl' ? section.len : 0), 0);
 const step = total / Math.max(16, samples);
 const sections = [];
 const positions = [0];
 const holes = [];
 for (const section of original) {
  if (section.kind === 'cyl') {
   const count = Math.max(1, Math.ceil(section.len / step));
   const len = section.len / count;
   for (let i = 0; i < count; i++) {
    sections.push({...section, len});
    positions.push(positions.at(-1) + len);
   }
  } else {
   holes.push({x: positions.at(-1), open: section.open});
   sections.push(section);
   positions.push(positions.at(-1));
  }
 }
 const state = Array(sections.length + 1);
 boreTransfer({...model, sections}, frequency, lossScale, [0, 0, 0, 0], (index, re, im, logScale, ur, ui) => {
  state[index] = {re, im, ur, ui, logScale};
 });
 const inlet = state[0];
 const denominator = inlet.re * inlet.re + inlet.im * inlet.im || 1e-30;

 const points = state.map((value, i) => {
  const scale = Math.exp(inlet.logScale - value.logScale) / denominator;
  const flowScale = scale * model.inletZ0;
  return {
   x: positions[i],
   re: (value.re * inlet.re + value.im * inlet.im) * scale,
   im: (value.im * inlet.re - value.re * inlet.im) * scale,
   flowRe: (value.ur * inlet.re + value.ui * inlet.im) * flowScale,
   flowIm: (value.ui * inlet.re - value.ur * inlet.im) * flowScale
  };
 });
 const max = Math.max(1e-12, ...points.map(point => Math.hypot(point.re, point.im)));
 const maxFlow = Math.max(1e-12, ...points.map(point => Math.hypot(point.flowRe, point.flowIm)));
 return {points, holes, length: positions.at(-1), max, maxFlow, frequency, fieldAnchors:model.fieldAnchors};
}
