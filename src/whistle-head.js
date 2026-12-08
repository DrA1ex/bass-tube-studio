import {t} from './i18n.js';
import {meshImplicit} from './mesh.js';

const box = (x, y, z, x0, x1, yHalf, z0, z1) => Math.max(x0 - x, x - x1, Math.abs(y) - yHalf, z0 - z, z - z1);
const tube = (r, z, radius, z0, z1) => Math.max(r - radius, z0 - z, z - z1);
const between = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const lidClearance = 0.15;
const overshoot = 0.5;
const sidePrintTilt = 50 * Math.PI / 180;
const sidePrintSine = Math.sin(sidePrintTilt);
const sidePrintCosine = Math.cos(sidePrintTilt);
const sidePrintFlat = 0.65;

function seatedSocket(h, radius, z, seatRadius) {
 // The 45° taper meets the mating outer diameter at the original seat
 // plane and continues inward to the bore. The guide keeps its diameter.
 const opening = between(seatRadius - z, h.bore, h.socketIR);
 return tube(radius, z, opening, -h.socketDepth - overshoot, seatRadius - h.bore + overshoot);
}

function sideBody(h, x, y, z, seatRadius) {
 const {socketOR, socketDepth, bore, width, wall, chamber, top, start, end, inlet,
  edgeLow, edgeHigh, bladeBack, flue, lidDepth, slope} = h;
 const radius = Math.hypot(x, y);
 const half = width / 2, shoulder = half + wall;
 const anchor = Math.sqrt(socketOR ** 2 - shoulder ** 2) * 0.95;
 const left = lerp(-anchor, inlet, between(z / chamber, 0, 1));
 const right = lerp(anchor, Math.max(anchor, bladeBack + wall), between(z / (chamber - 2 * wall), 0, 1));
 const round = tube(radius, z, socketOR, -socketDepth, top);
 const cheeks = box(x, y, z, left, right, shoulder, 0, top);
 const outside = Math.min(round, cheeks);

 const socket = seatedSocket(h, radius, z, seatRadius);
 const neckTop = chamber - wall + overshoot;
 const neckRise = neckTop - z;
 const neck = Math.max(tube(radius, z, bore, -overshoot, neckTop), start - 0.06 - neckRise - x,
  Math.abs(y) - half - neckRise);
 // Only the pocket behind the blade needs a sloped roof. Keep the
 // original opening and full-width labium at the front of the blade.
 const pocketRoof = Math.min(Math.abs(y), Math.max(0, x - end - 0.15));
 const pocket = Math.max(box(x, y, z, start - 0.06, bladeBack, half, chamber - 2 * wall, edgeLow),
  z - edgeLow + pocketRoof);
 const window = box(x, y, z, start, end, half, chamber - 2 * wall, top + overshoot);
 const integrated = h.cover === 'integrated';
 const roof = integrated ? chamber + flue : top + overshoot;
 const windway = box(x, y, z, inlet - overshoot, start + overshoot, half, chamber, roof);
 const lidSeat = integrated ? Infinity
  : box(x, y, z, inlet - overshoot, start, shoulder + lidClearance, chamber + lidDepth, top + overshoot);
 const bevel = Math.max(box(x, y, z, end, bladeBack, half, edgeHigh, top + overshoot), edgeHigh + (x - end) * slope - z);
 // Tilt the complete head along the windway. An external flat gives it a
 // print surface without touching the circular socket or changing the flue.
 const bed = integrated ? sidePrintFlat - (y + socketOR) * sidePrintSine - (z + socketDepth) * sidePrintCosine : -Infinity;
 return Math.max(outside, bed, -Math.min(socket, neck, pocket, window, windway, lidSeat, bevel));
}

function axialRadius(h, z) {
 if (z <= h.coneStart) return h.socketOR;
 if (z <= h.beltStart) return h.socketOR + z - h.coneStart;
 if (z <= h.cupCone) return 16.72;
 const taper = lerp(16.72, 16.055, between((z - h.cupCone) / 9.5, 0, 1));
 // The flare begins below the lip seat so the annular lip has material
 // connecting it to the cup at the full radius of the mating opening.
 return Math.max(taper, lerp(16.055, h.radius, between((z - h.cupRim + 1) / 2, 0, 1)));
}

// Distance to one of the four diagonal feed channels. The nearest one is
// selected in the first quadrant by folding the other three onto it.
function axialFeed(x, y, z, cupFloor) {
 const radial = (Math.abs(x) + Math.abs(y)) * Math.SQRT1_2;
 const across = (Math.abs(x) - Math.abs(y)) * Math.SQRT1_2;
 const fromStartR = radial - 12.11, fromStartZ = z - cupFloor - 0.5;
 const along = -(fromStartR + fromStartZ) * Math.SQRT1_2;
 const perpendicular = (fromStartR - fromStartZ) * Math.SQRT1_2;
 const radius = 1.5;
 const cylinder = Math.hypot(perpendicular, across) - radius;
 // The crown opens upward along the build direction, retaining the round
 // diameter through the passage and letting both sides support the roof.
 const crown = Math.max(perpendicular + radius * Math.SQRT1_2,
  Math.abs(across) - radius * Math.SQRT2 - perpendicular);
 return Math.max(Math.min(cylinder, crown), -1 - along, along - 8.11 * Math.SQRT2);
}

function axialBody(h, x, y, z, seatRadius) {
 const radius = Math.hypot(x, y);
 const rim = h.cupRim, cupFloor = rim - 4;
 const outer = tube(radius, z, axialRadius(h, z), -h.socketDepth, h.top);
 const centralPost = tube(radius, z, 11, cupFloor - overshoot, rim - 1);
 const cup = Math.max(tube(radius, z, 13.22, cupFloor, h.top + overshoot), -centralPost);
 const upperOpening = tube(radius, z, 16.2, rim, h.top + overshoot);
 const socket = seatedSocket(h, radius, z, seatRadius);
 // Roof slopes meet on a narrow bridge. The flue outlet stays at its
 // original height and width, and short windows still reach the labium.
 const flueDistance = Math.max(0, h.bore - h.flue - x, x - h.bore);
 const roof = Math.min(Math.abs(y), flueDistance, h.window - overshoot);
 const bore = Math.max(tube(radius, z, h.bore, -overshoot, h.windowTop), z - h.windowTop + roof);
 // Four planar slopes leave extra room at the diagonal feed junctions.
 // The cylindrical shaft boundary and the closed top stay in the same place.
 const shaftRoof = Math.max(Math.abs(x), Math.abs(y)) + z - h.roofApex;
 const shaft = Math.max(tube(radius, z, h.shaft, h.shaftBottom, h.roofApex), shaftRoof);
 const feed = axialFeed(x, y, z, cupFloor);
 const flue = box(x, y, z, h.bore - h.flue, h.bore, h.width / 2, h.windowTop - 0.1, h.shaftBottom + 0.1);
 // Leave the rectangular exit at the outside wall with a short, exposed ledge.
 const outsideWall = Math.sqrt(Math.max(0, h.socketOR * h.socketOR - y * y));
 const rimDistance = Math.max(0, outsideWall - 0.25 - x);
 const window = Math.max(box(x, y, z, 0, h.socketOR + overshoot, h.width / 2, h.chamber, h.windowTop),
  z - h.windowTop + Math.min(roof, rimDistance));
 // A short internal relief meets the blade heel across the window width.
 // At the labium height the inner and outer cutters leave the specified edge.
 const heelZ = Math.max(h.bevelBottom, h.chamber - 4);
 const heelX = lerp(h.bore * 0.4, h.edgeInner, between((z - heelZ) / (h.chamber - heelZ), 0, 1));
 const relief = box(x, y, z, 0, heelX, h.width / 2, heelZ, h.chamber + 0.1);
 const bevel = Math.max(box(x, y, z, h.edgeOuter, h.socketOR + 1, h.width / 2, h.bevelBottom, h.chamber),
  h.chamber - (x - h.edgeOuter) / h.slope - z);
 return Math.max(outer, -Math.min(cup, upperOpening, socket, bore, shaft, feed, flue, window, relief, bevel));
}

function orient(m, d, {assembled, datum = 0, yaw = 0, flip = false, tilt = 0, lift = 0}) {
 const first = d.segments[0];
 const dx = assembled ? first.x : 0, dy = assembled ? first.y : 0;
 const dz = (assembled ? first.z0 + datum : 0) + lift;
 const c = Math.cos(yaw), s = Math.sin(yaw);
 const ct = flip ? -1 : Math.cos(tilt), st = Math.sin(tilt);
 const limits = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
 for (let i = 0; i < m.positions.length; i += 3) {
  const x = m.positions[i], rawY = m.positions[i + 1], rawZ = m.positions[i + 2];
  const y = rawY * ct - rawZ * st;
  const a = c * x - s * y + dx, b = s * x + c * y + dy, z = dz + rawY * st + rawZ * ct;
  m.positions[i] = a; m.positions[i + 1] = b; m.positions[i + 2] = z;
  limits[0] = Math.min(limits[0], a); limits[1] = Math.max(limits[1], a);
  limits[2] = Math.min(limits[2], b); limits[3] = Math.max(limits[3], b);
  limits[4] = Math.min(limits[4], z); limits[5] = Math.max(limits[5], z);
  if (m.normals) {
   const nx = m.normals[i], rawNY = m.normals[i + 1], rawNZ = m.normals[i + 2];
   const ny = rawNY * ct - rawNZ * st;
   m.normals[i] = c * nx - s * ny;
   m.normals[i + 1] = s * nx + c * ny;
   m.normals[i + 2] = rawNY * st + rawNZ * ct;
  }
 }
 return {...m, bounds: limits};
}

export function whistleHeadMesh(d, {assembled = false, smooth = false} = {}) {
 const h = d.p.whistle;
 if (!h) throw Error(t("Select the whistle source to use a whistle head."));
 const r = h.axial ? h.radius : h.socketOR;
 const bounds = h.axial ? [-r, r, -r, r] : [Math.min(h.inlet, -r), Math.max(h.bladeBack + h.wall, r), -r, r];
 const body = h.axial ? axialBody : sideBody;
 const seatRadius = d.p.seatResolved / 2;
 const field = (x, y, z) => body(h, x, y, z - h.socketDepth, seatRadius);
 const m = meshImplicit(field, bounds, h.top + h.socketDepth, Math.min(0.17, h.edge / 2), {smooth});
 const printSide = !assembled && h.cover === 'integrated';
 const tilt = printSide ? sidePrintTilt : 0;
 const lift = printSide ? h.socketOR * sidePrintSine - sidePrintFlat : 0;
 return {...orient(m, d, {assembled, datum: -h.socketDepth, yaw: h.azimuth, tilt, lift}), spec: h};
}

// Plate for a separate side head, including replacements for earlier prints.
export function whistleLidMesh(d, {assembled = false, smooth = false, flue = d.p.whistle?.flue} = {}) {
 const h = d.p.whistle;
 if (!h || h.axial) throw Error(t("The lid is available for the side whistle head."));
 if (!h.lids.includes(flue)) throw Error(t("Unknown lid slit size."));
 const half = h.width / 2;
 const shoulder = half + h.wall;
 const roof = h.chamber + h.lidDepth;
 const field = (x, y, zPrint) => {
  const z = h.top - zPrint;
  const plate = box(x, y, z, h.inlet, h.start, shoulder, roof, h.top);
  if (h.lidDepth - flue < 1e-8) return plate;
  const insert = box(x, y, z, h.inlet, h.start, half - 0.1, h.chamber + flue, roof + 0.1);
  return Math.min(plate, insert);
 };
 const m = meshImplicit(field, [h.inlet, h.start, -shoulder, shoulder], h.top - h.chamber - flue, 0.15, {smooth});
 return {...orient(m, d, {assembled, datum: h.top, flip: assembled}), spec: h};
}
