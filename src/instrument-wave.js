import {roofAngle} from './fdm.js';
import {mouthpieceSpec} from './mouthpiece.js';
import {returnSliderPath} from './return-slider-path.js';

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// Route of the printed bore from membrane to exit. Coordinates and distances
// are millimetres. The TMM uses effective lengths for the head and bends, so
// anchors below register those acoustic distances to their physical locations.
export function instrumentWaveRoute(d, pressure, travel = 0) {
 const first = d.segments?.[0];
 if (!first) return null;
 const movingReturns = d.slider?.returns?.length;
 const endSlider = movingReturns ? null : d.slider;
 const whistle = d.p.whistle;
 const mp = whistle ? null : mouthpieceSpec(d);
 const headLength = whistle?.neck ?? Math.max(0, mp.rimZ - mp.socketDepth);
 const route = [];
 const pieces = [];
 let distance = 0;
 const addPiece = (kind, points) => {
  if (!points.length) return;
  const start = route.length ? route.at(-1) : null;
  const all = start ? [start, ...points] : points;
  for (const point of points) route.push(point);
  pieces.push({kind, points: all});
 };
 const make = (x, y, z, s) => ({x, y, z, s});
 const headSteps = Math.max(1, Math.ceil(headLength / 1.6));
 addPiece('head', Array.from({length:headSteps+1}, (_,i)=>{
  const s = headLength*i/headSteps;
  return make(first.x,first.y,first.z0+headLength-s,s);
 }));
 distance = headLength;
 const segments = movingReturns ? returnSliderPath(d, travel) : d.segments.slice(0, 2 * d.n - 1);
 for (const segment of segments) {
  if (segment.kind === 'line') {
   const length = Math.abs(segment.z1 - segment.z0);
   const count = Math.max(1, Math.ceil(length / 1.6));
   const points = [];
   for (let i = 1; i <= count; i++) {
    const t = i / count;
    const point = make(segment.x, segment.y, segment.z0 + (segment.z1 - segment.z0) * t, distance + length * t);
    if (segment.radius !== undefined) point.radius = segment.radius;
    points.push(point);
   }
   addPiece('line', points);
   distance += length;
  } else {
   const R = d.p.R;
   const length = Math.PI * R;
   const count = Math.max(8, Math.ceil(length / 1.6));
   const points = [];
   for (let i = 1; i <= count; i++) {
    const a = Math.PI * i / count;
    const point=make(segment.x - R * segment.ux * Math.cos(a), segment.y - R * segment.uy * Math.cos(a), segment.z + segment.sign * R * Math.sin(a), distance + length * i / count);
    if (segment.fdm ?? d.p.fdm) point.roof={
     angle:roofAngle(d.p.fdmAngle,Math.sin(a)), ux:segment.ux, uy:segment.uy,
     radial:-segment.sign*Math.cos(a), vertical:Math.sin(a)
    };
    points.push(point);
   }
   addPiece('turn', points);
   distance += length;
  }
 }
 if (endSlider) {
  const end = route.at(-1);
  const extra = Math.max(0, travel) + endSlider.flange;
  const count = Math.max(1, Math.ceil(extra / 1.6));
  const points = [];
  for (let i = 1; i <= count; i++) points.push(make(end.x, end.y, end.z - extra * i / count, distance + extra * i / count));
  addPiece('slider', points);
  distance += extra;
 }

 const anchors = [[0, 0]];
 if (pressure.fieldAnchors) {
  for (const [s, acoustic] of pressure.fieldAnchors) anchors.push([headLength + s, acoustic * 1000]);
 } else {
  const correctionPerBend = whistle ? 0 : (d.p.bendCorrection || 0);
  const bendCorrection = (d.n - 1) * correctionPerBend;
  const sliderAcoustic = endSlider ? endSlider.tenon + endSlider.flange : 0;
  const mainEnd = endSlider ? Math.max(d.p.joint, d.L - endSlider.tenon + travel) : distance - headLength;
  const mainAcoustic = mainEnd - d.p.joint + bendCorrection;
  const headAcoustic = pressure.length * 1000 - mainAcoustic - sliderAcoustic;
  anchors.push([headLength + d.p.joint, headAcoustic]);
  const offset = headAcoustic - headLength - d.p.joint;
  let correction = 0;
  for (const piece of pieces) {
   if (piece.kind !== 'turn') continue;
   const start = piece.points[0].s, end = piece.points.at(-1).s;
   anchors.push([start,start+offset+correction]);
   correction += correctionPerBend;
   anchors.push([end,end+offset+correction]);
  }
 }
 const visualHoles = (d.holes || []).slice().sort((a, b) => a.s - b.s);
 for (let i = 0; i < Math.min(visualHoles.length, pressure.holes.length); i++) {
  anchors.push([headLength + visualHoles[i].s, pressure.holes[i].x * 1000]);
 }
 anchors.push([distance, pressure.length * 1000]);
 anchors.sort((a, b) => a[0] - b[0]);
 const acousticAt = s => {
  for (let i = 1; i < anchors.length; i++) {
   const [s1, a1] = anchors[i];
   if (s <= s1 || i === anchors.length - 1) {
    const [s0, a0] = anchors[i - 1];
    return clamp((a0 + (a1 - a0) * (s - s0) / Math.max(1e-9, s1 - s0)) / 1000, 0, pressure.length);
   }
  }
  return pressure.length;
 };
 for (const point of route) point.acoustic = acousticAt(point.s);
 return {points:route, pieces, length:distance, headLength, anchors, cupRadius:whistle?.bore ?? mp.cupIR};
}
