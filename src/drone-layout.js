// Paired layout adapted from Bass_Tube_Generator (MIT), see LICENSE.
import {hullDistance} from './layout.js';
export const droneInletSpacing = 48;
const fingerReach = 25;

function pointSegment(p, a, b) {
 const dx = b[0] - a[0], dy = b[1] - a[1];
 const span = dx * dx + dy * dy;
 const t = span ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / span)) : 0;
 return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

function segmentDistance([a, b], [c, d]) {
 const ux = b[0] - a[0], uy = b[1] - a[1], vx = d[0] - c[0], vy = d[1] - c[1];
 const cross = ux * vy - uy * vx;
 if (Math.abs(cross) > 1e-8) {
  const dx = c[0] - a[0], dy = c[1] - a[1];
  const t = (dx * vy - dy * vx) / cross, s = (dx * uy - dy * ux) / cross;
  if (t >= 0 && t <= 1 && s >= 0 && s <= 1) return 0;
 }
 return Math.min(pointSegment(a, c, d), pointSegment(b, c, d), pointSegment(c, a, b), pointSegment(d, a, b));
}

function projectedRoute(cols, p) {
 const outer = p.outer / 2;
 const straights = cols.map((c, i) => ({edge: [c, c], radius: i ? outer : Math.max(outer, p.seatResolved / 2)}));
 const returns = cols.slice(1).map((c, i) => ({edge: [cols[i], c], radius: p.turnPlanar}));
 return [...straights, ...returns];
}

export function droneFingerClearance(p, cols, hulls, line, ux, uy) {
 const radius = p.outer / 2;
 const ray = [[line.x + radius * ux, line.y + radius * uy],
  [line.x + (radius + fingerReach) * ux, line.y + (radius + fingerReach) * uy]];
 let clearance = Infinity;
 for (let i = 0; i < cols.length; i++) {
  const c = cols[i], outer = i ? radius : Math.max(radius, p.seatResolved / 2);
  clearance = Math.min(clearance, segmentDistance(ray, [c, c]) - outer);
  if (i) clearance = Math.min(clearance, segmentDistance(ray, [cols[i - 1], c]) - p.turnPlanar);
 }
 for (const hull of hulls) {
  if (hullDistance(hull, ray[0][0], ray[0][1]) <= 0) return 0;
  for (let i = 0; i < hull.length; i++) {
   clearance = Math.min(clearance, segmentDistance(ray, [hull[i], hull[(i + 1) % hull.length]]));
  }
 }
 return clearance;
}

export function columnBounds(cols, p, inletIndices = [0]) {
 const radius = Math.max(p.outer / 2 + 0.05, p.turnPlanar);
 const boundRadii = cols.map((_, i) => inletIndices.includes(i) ? Math.max(radius, p.seatResolved / 2) : radius);
 return [
  Math.min(...cols.map(([x], i) => x - boundRadii[i])),
  Math.max(...cols.map(([x], i) => x + boundRadii[i])),
  Math.min(...cols.map(([, y], i) => y - boundRadii[i])),
  Math.max(...cols.map(([, y], i) => y + boundRadii[i]))
 ];
}

// Search reverse-route orientations as in the original generator. Exact
// distances between projected segments also reject intersecting return paths.
// The melody remains fixed, so explicit column and angle pins stay physical.
export function placeDrone(melody, drone, hasAccess) {
 const {p, n, cols} = melody;
 const origin = cols[0], first = drone[0], main = projectedRoute(cols, p);
 const gap = Math.max(p.gap, 0.5);
 const spins = p.layout === 'square' ? 4 : 6;
 const shapes = [];
 for (const mirror of [1, -1]) {
  for (let turn = 0; turn < spins; turn++) {
   const angle = 2 * Math.PI * turn / spins, ux = Math.cos(angle), uy = Math.sin(angle);
   shapes.push(drone.map(([x, y]) => {
    const dx = x - first[0], dy = (y - first[1]) * mirror;
    return [dx * ux - dy * uy, dx * uy + dy * ux];
   }));
  }
 }

 let best = null;
 for (let degrees = 0; degrees < 360; degrees += 5) {
  const angle = degrees * Math.PI / 180;
  const x = origin[0] + droneInletSpacing * Math.cos(angle), y = origin[1] + droneInletSpacing * Math.sin(angle);
  const socketR = Math.max(p.outer / 2, p.seatResolved / 2);
  if (main.some(({edge: [a, b], radius}) => pointSegment([x, y], a, b) < radius + socketR + gap - 1e-8)) continue;
  for (const shape of shapes) {
   const droneCols = shape.map(([u, v]) => [u + x, v + y]);
   const all = [...cols, ...droneCols], bounds = columnBounds(all, p, [0, n]);
   const w = bounds[1] - bounds[0], d = bounds[3] - bounds[2], area = w * d;
   if (w > p.width || d > p.depth || (best && area > best.area + 1e-8)) continue;
   const other = projectedRoute(droneCols, p);
   let clearance = Infinity;
   for (const a of main) {
    for (const b of other) {
     clearance = Math.min(clearance, segmentDistance(a.edge, b.edge) - a.radius - b.radius);
     if (clearance < gap - 1e-8) break;
    }
    if (clearance < gap - 1e-8) break;
   }
   if (clearance < gap - 1e-8 || (best && area >= best.area - 1e-8 && clearance <= best.clearance)) continue;
   if (!hasAccess(droneCols)) continue;
   best = {cols: droneCols, bounds, w, d, area, clearance};
  }
 }
 return best;
}
