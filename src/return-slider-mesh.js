import {t} from './i18n.js';
import {mesh} from './mesh.js';

// The connected moving piece prints on its own plinth at Z=0. Assembly
// translates it along the socket axes without regenerating the triangles.
export function returnSliderMesh(d, {assembled = false, travel = 0, step} = {}) {
 const s = d.slider;
 if (!s?.returns) throw Error(t("This instrument has no moving bends."));
 if (!Number.isFinite(travel) || travel < 0 || travel > s.travel) throw Error(t("The moving bend assembly is outside its calculated travel."));
 const top = s.baseHeight + s.tenon;
 const cols = s.legs.map(i => d.cols[i]);
 const segments = [];
 for (let i = 0; i < s.returns.length; i++) {
  const turn = d.segments[2 * s.returns[i].column + 1];
  for (const [x, y] of cols.slice(2 * i, 2 * i + 2)) {
   segments.push({
    kind: 'line', x, y, z0: s.turnHeight, z1: top,
    tenonZ: s.baseHeight, tenonOuter: s.outer, tenonInner: s.inner,
    tenonBoreZ: s.baseHeight - s.web, tenonTaper: s.taper
   });
  }
  segments.push({...turn, z: s.turnHeight});
 }
 const moving = {
  p: d.p, n: cols.length, cols, segments,
  inlet: top, bottom: s.baseHeight - 0.5,
  bounds: s.printBounds, outletRelief: s.outletRelief
 };
 // Preserve the one-millimetre insert wall and mating diameters.
 const h = Math.max(0.1, Math.min(step ?? 0.4, 0.4, d.p.wall / 2.5, (s.outer - s.inner) / 2.5));
 const result = mesh(moving, h);
 if (assembled) {
  const shift = s.shoulderZ - s.baseHeight - travel;
  for (let i = 2; i < result.positions.length; i += 3) result.positions[i] += shift;
  result.bounds[4] += shift;
  result.bounds[5] += shift;
 }
 return result;
}
