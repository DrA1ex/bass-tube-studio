// Parametric 3D-printable membranophone mouthpiece (pressure chamber + tapered angled windway)
// and matching Morse-taper membrane retaining ring with smooth cross grille.
// Both parts are built as exact watertight analytical manifold meshes in support-free print
// orientation (or transformed into assembled position on top of the bass tube inlet for 3D preview).

const TAU = Math.PI * 2;

function createMeshBuilder() {
 const verts = [];
 const tris = [];
 const vmap = new Map();

 function addVertex(x, y, z) {
  const kx = Math.round(x * 1e5);
  const ky = Math.round(y * 1e5);
  const kz = Math.round(z * 1e5);
  const key = `${kx},${ky},${kz}`;
  const existing = vmap.get(key);
  if (existing !== undefined) return existing;
  const idx = verts.length / 3;
  verts.push(x, y, z);
  vmap.set(key, idx);
  return idx;
 }

 function addTri(a, b, c) {
  if (a === b || b === c || c === a) return;
  const ax = verts[a * 3], ay = verts[a * 3 + 1], az = verts[a * 3 + 2];
  const bx = verts[b * 3], by = verts[b * 3 + 1], bz = verts[b * 3 + 2];
  const cx = verts[c * 3], cy = verts[c * 3 + 1], cz = verts[c * 3 + 2];
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (nx * nx + ny * ny + nz * nz < 1e-18) return;
  tris.push(a, b, c);
 }

 function addQuad(a, b, c, d) {
  addTri(a, b, c);
  addTri(a, c, d);
 }

 // Connect two coplanar/monotone vertex chains A[0..na] and B[0..nb] (with a->b orientation) cleanly.
 function addZipper(chainA, chainB, paramA, paramB, flip = false) {
  let i = 0, j = 0;
  const na = chainA.length - 1, nb = chainB.length - 1;
  while (i < na || j < nb) {
   const takeA = j >= nb || (i < na && paramA[i + 1] <= paramB[j + 1]);
   if (takeA) {
    if (flip) addTri(chainA[i], chainB[j], chainA[i + 1]);
    else addTri(chainA[i], chainA[i + 1], chainB[j]);
    i++;
   } else {
    if (flip) addTri(chainA[i], chainB[j], chainB[j + 1]);
    else addTri(chainA[i], chainB[j + 1], chainB[j]);
    j++;
   }
  }
 }

 function build({smooth = false, creaseDeg = 34} = {}) {
  const triCount = tris.length / 3;
  const positions = new Float32Array(triCount * 9);
  const faceNormals = smooth ? new Float32Array(triCount * 3) : null;
  const faceAreas = smooth ? new Float32Array(triCount) : null;
  const vertFaces = smooth ? Array.from({length: verts.length / 3}, () => []) : null;

  let volume = 0;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;

  for (let t = 0; t < triCount; t++) {
   const ia = tris[t * 3], ib = tris[t * 3 + 1], ic = tris[t * 3 + 2];
   const ax = verts[ia * 3], ay = verts[ia * 3 + 1], az = verts[ia * 3 + 2];
   const bx = verts[ib * 3], by = verts[ib * 3 + 1], bz = verts[ib * 3 + 2];
   const cx = verts[ic * 3], cy = verts[ic * 3 + 1], cz = verts[ic * 3 + 2];

   const o = t * 9;
   positions[o] = ax; positions[o + 1] = ay; positions[o + 2] = az;
   positions[o + 3] = bx; positions[o + 4] = by; positions[o + 5] = bz;
   positions[o + 6] = cx; positions[o + 7] = cy; positions[o + 8] = cz;

   if (ax < minX) minX = ax; if (ax > maxX) maxX = ax;
   if (bx < minX) minX = bx; if (bx > maxX) maxX = bx;
   if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
   if (ay < minY) minY = ay; if (ay > maxY) maxY = ay;
   if (by < minY) minY = by; if (by > maxY) maxY = by;
   if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
   if (az < minZ) minZ = az; if (az > maxZ) maxZ = az;
   if (bz < minZ) minZ = bz; if (bz > maxZ) maxZ = bz;
   if (cz < minZ) minZ = cz; if (cz > maxZ) maxZ = cz;

   const ux = bx - ax, uy = by - ay, uz = bz - az;
   const vx = cx - ax, vy = cy - ay, vz = cz - az;
   const xx = uy * vz - uz * vy, xy = uz * vx - ux * vz, xz = ux * vy - uy * vx;
   volume += (ax * xx + ay * xy + az * xz) / 6;

   if (smooth) {
    const area2 = Math.hypot(xx, xy, xz) || 1;
    faceNormals[t * 3] = xx / area2;
    faceNormals[t * 3 + 1] = xy / area2;
    faceNormals[t * 3 + 2] = xz / area2;
    faceAreas[t] = area2;
    vertFaces[ia].push(t);
    vertFaces[ib].push(t);
    vertFaces[ic].push(t);
   }
  }

  let normals = null;
  if (smooth) {
   normals = new Float32Array(triCount * 9);
   const cosCrease = Math.cos(creaseDeg * Math.PI / 180);
   for (let t = 0; t < triCount; t++) {
    const fnx = faceNormals[t * 3], fny = faceNormals[t * 3 + 1], fnz = faceNormals[t * 3 + 2];
    for (let k = 0; k < 3; k++) {
     const vi = tris[t * 3 + k];
     const inc = vertFaces[vi];
     let sx = 0, sy = 0, sz = 0;
     for (let m = 0; m < inc.length; m++) {
      const f = inc[m];
      const nx = faceNormals[f * 3], ny = faceNormals[f * 3 + 1], nz = faceNormals[f * 3 + 2];
      if (fnx * nx + fny * ny + fnz * nz >= cosCrease) {
       const w = faceAreas[f];
       sx += nx * w; sy += ny * w; sz += nz * w;
      }
     }
     const len = Math.hypot(sx, sy, sz) || 1;
     const o = t * 9 + k * 3;
     normals[o] = sx / len;
     normals[o + 1] = sy / len;
     normals[o + 2] = sz / len;
    }
   }
  }

  return {
   positions,
   normals,
   triangles: triCount,
   volume: Math.abs(volume),
   bounds: [minX, maxX, minY, maxY, minZ, maxZ],
   step: 0
  };
 }

 return {addVertex, addTri, addQuad, addZipper, build};
}

function transformMesh(m, {x = 0, y = 0, z = 0, yaw = 0, flipZ = false, flipHeight = 0} = {}) {
 const ca = Math.cos(yaw), sa = Math.sin(yaw);
 const pos = m.positions;
 const nrm = m.normals;
 let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
 for (let i = 0; i < pos.length; i += 3) {
  let px = pos[i], py = pos[i + 1], pz = pos[i + 2];
  if (flipZ) {
   py = -py;
   pz = flipHeight - pz;
  }
  const wx = x + px * ca - py * sa;
  const wy = y + px * sa + py * ca;
  const wz = z + pz;
  pos[i] = wx;
  pos[i + 1] = wy;
  pos[i + 2] = wz;
  if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
  if (wy < minY) minY = wy; if (wy > maxY) maxY = wy;
  if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;
  if (nrm) {
   let nx = nrm[i], ny = nrm[i + 1], nz = nrm[i + 2];
   if (flipZ) {
    ny = -ny;
    nz = -nz;
   }
   nrm[i] = nx * ca - ny * sa;
   nrm[i + 1] = nx * sa + ny * ca;
   nrm[i + 2] = nz;
  }
 }
 m.bounds = [minX, maxX, minY, maxY, minZ, maxZ];
 // Flipping both Y and Z preserves handedness (det = +1), so triangle winding stays outward.
 return m;
}

// Robust 2D ear-clipping triangulator for simple CCW polygons.
function triangulateSimple2D(pts) {
 const n = pts.length;
 if (n < 3) return [];
 const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

 // Ensure CCW orientation.
 let area2 = 0;
 for (let i = 0; i < n; i++) {
  const a = pts[i], b = pts[(i + 1) % n];
  area2 += a[0] * b[1] - b[0] * a[1];
 }
 const idx = Array.from({length: n}, (_, i) => (area2 >= 0 ? i : n - 1 - i));

 function pointInTri(p, a, b, c) {
  const c1 = cross(a, b, p), c2 = cross(b, c, p), c3 = cross(c, a, p);
  return c1 >= -1e-9 && c2 >= -1e-9 && c3 >= -1e-9;
 }

 const out = [];
 let guard = 0;
 while (idx.length > 3 && guard++ < n * n * 2) {
  let clipped = false;
  const m = idx.length;
  for (let i = 0; i < m; i++) {
   const prev = idx[(i + m - 1) % m], curr = idx[i], next = idx[(i + 1) % m];
   const a = pts[prev], b = pts[curr], c = pts[next];
   if (cross(a, b, c) <= 1e-10) continue;
   let hasInside = false;
   for (let j = 0; j < m; j++) {
    const k = idx[j];
    if (k === prev || k === curr || k === next) continue;
    if (pointInTri(pts[k], a, b, c)) { hasInside = true; break; }
   }
   if (hasInside) continue;
   out.push([prev, curr, next]);
   idx.splice(i, 1);
   clipped = true;
   break;
  }
  if (!clipped) break;
 }
 if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
 return out;
}

export function mouthpieceSpec(d) {
 const p = d.p;
 const socketIR = p.seatResolved * 0.5 + (p.headSocketClearance ?? 0.15);
 const socketDepth = p.seatLength;

 // Inner resonator tube: matches the instrument's bore with a positive tube-seat stop shelf.
 const innerIR = Math.max(2.5, Math.min(p.sa, socketIR - 1.0));
 const innerWall = Math.max(1.5, Math.min(2.4, Math.max(socketIR - innerIR + 1.0, p.wall)));
 const innerOR = Math.max(socketIR + 1.0, innerIR + innerWall);

 // Concentric annular pressure chamber around the inner resonator tube.
 const chamberGap = p.headChamberGap ?? 2.2;
 const cupIR = innerOR + chamberGap;

 const shelfH = 1.0;
 const chamberFloorZ = socketDepth + shelfH;
 const chamberHeight = p.headChamberHeight ?? 14;
 const cupHeight = chamberFloorZ + chamberHeight;
 const rimProtrusion = p.headRimProtrusion ?? 0.8;
 const totalH = cupHeight + rimProtrusion;
 const rimZ = totalH;

 // Angled tapered flat blowpipe (windway nozzle).
 const blowAngleDeg = p.headBlowAngle ?? 40;
 const blowAngle = blowAngleDeg * Math.PI / 180;
 const blowLength = p.headBlowLength ?? 20;
 const ca = Math.max(0.45, Math.cos(blowAngle));
 const windwayT = p.headWindwayHeight ?? 2.3;
 const windwayH = Math.min(chamberHeight - 3.5, windwayT / ca);
 const blowWallT = 0.85;
 const blowWallV = blowWallT / ca;
 const blowWallSide = 1.25;

 // Outer cup body with matching 4° Morse taper above the blowpipe junction.
 const taperAngleDeg = p.headTaperAngle ?? 4.0;
 const taperSlope = Math.tan(taperAngleDeg * Math.PI / 180);
 const zTaperStart = Math.min(cupHeight - 4.0, chamberFloorZ + windwayH + blowWallV);
 const taperSpan = Math.max(2.0, cupHeight - zTaperStart);
 const cupWallTop = Math.max(2.2, Math.min(3.4, Math.max(2.6, p.wall + 0.8)));
 const cupORTop = cupIR + cupWallTop;
 const cupORBase = cupORTop + taperSpan * taperSlope;
 const cupOR = cupORTop;
 const cupWall = cupORBase - cupIR;
 const socketOR = cupORBase;

 // Support-free bottom chamfer and raised conical-flare inner sealing lip.
 const bottomChamferR = Math.min(3.0, Math.max(1.0, cupORBase - socketIR - 2.6));
 const bottomChamferZ = Math.min(chamberFloorZ - 1.5, bottomChamferR * 1.18);
 const innerCrownWidth = Math.min(1.0, Math.max(0.75, (innerOR - innerIR) * 0.44));
 const innerLipIR = Math.max(innerIR, innerOR - innerCrownWidth);
 const boreFlareStartZ = Math.max(socketDepth + 0.8, totalH - Math.min(7.0, chamberHeight * 0.48));

 // Blowpipe horizontal entry & tapered mouthpiece tip widths.
 const maxInnerHW = Math.max(3.0, cupIR * 0.72);
 const baseInnerHW = Math.min(maxInnerHW, Math.max(4.5, (p.headBlowWidth ?? 18) * 0.5 + 0.2));
 const baseOuterHW = Math.min(cupORBase * 0.78, baseInnerHW + blowWallSide);
 const tipOuterHW = Math.max(4.8, Math.min(baseOuterHW - 0.8, (p.headBlowWidth ?? 18) * 0.5));
 const tipInnerHW = Math.max(2.6, tipOuterHW - blowWallSide);
 const windwayHalfW = tipInnerHW;
 const windwayHalfT = windwayT * 0.5;
 const blowWall = blowWallT;

 // Matching Morse-taper membrane retaining ring (reference: ring.stl).
 const membraneClearance = p.headMembraneClearance ?? 0.45;
 const capHeight = p.headCapHeight ?? 9.1;
 const grilleThickness = Math.min(capHeight - 3.5, Math.max(0.6, p.headGrilleThickness ?? 0.8));
 const boreStepZ = grilleThickness + 0.4;
 const capTaperSpan = Math.max(2.0, capHeight - boreStepZ);

 // Open mouth radius (capIRBottom) clears cupORTop by membraneClearance; inner bore tapers
 // at the same Morse angle so pushing the ring down tensions and clamps the membrane evenly.
 const capIRBottom = cupORTop + membraneClearance;
 const capIRTop = Math.max(cupIR + 0.7, capIRBottom - capTaperSpan * taperSlope);
 const capIR = capIRBottom;
 const grilleLipIR = Math.max(innerOR + 1.0, capIRTop - 0.82);
 const capWall = Math.max(1.75, Math.min(2.8, Math.max(1.95, p.wall)));
 const capOR = capIRTop + capWall;
 const skirtFlare = 2.0;
 const capFlareMaxR = capOR + skirtFlare;
 const capFlareStartZ = Math.max(grilleThickness + 1.2, capHeight - 4.0);
 const capTopThickness = grilleThickness;
 const capRibHalf = Math.min(2.2, Math.max(1.1, grilleLipIR * 0.1));

 // Choose an outward blowpipe angle away from the centroid of the tube bundle.
 let assemblyYaw = 0;
 if (d.cols?.length > 1) {
  const [x0, y0] = d.cols[0];
  let cx = 0, cy = 0;
  for (const [tx, ty] of d.cols) { cx += tx; cy += ty; }
  cx /= d.cols.length; cy /= d.cols.length;
  const dx = x0 - cx, dy = y0 - cy;
  if (Math.hypot(dx, dy) > 1e-3) assemblyYaw = Math.atan2(dy, dx);
  else assemblyYaw = -Math.PI * 0.75;
 }

 return {
  cupWall, cupWallTop, innerWall, socketIR, socketOR, socketDepth,
  innerIR, innerOR, innerLipIR, boreFlareStartZ, chamberGap, cupIR, cupOR, cupORTop, cupORBase,
  shelfH, chamberFloorZ, chamberHeight, cupHeight, rimProtrusion, totalH, rimZ,
  taperAngleDeg, taperSlope, zTaperStart, bottomChamferR, bottomChamferZ,
  blowAngle, blowAngleDeg, blowLength, blowWall, blowWallT, blowWallV, blowWallSide,
  windwayT, windwayH, windwayHalfW, windwayHalfT,
  baseInnerHW, baseOuterHW, tipInnerHW, tipOuterHW,
  membraneClearance, capIR, capIRTop, capIRBottom, grilleLipIR,
  capWall, capOR, capHeight, skirtFlare, capFlareMaxR, capFlareStartZ,
  capTopThickness, grilleThickness, boreStepZ, capRibHalf,
  assemblyYaw
 };
}

// Build a clean sorted angle array in (-PI, PI] containing exact port boundary angles.
function buildMouthpieceAngles(thetaOut, thetaIn, baseCount = 88) {
 const raw = [];
 const pushSpan = (a, b, steps) => {
  for (let i = 0; i <= steps; i++) raw.push(a + (b - a) * (i / steps));
 };
 pushSpan(-thetaOut, thetaOut, 12);
 pushSpan(-thetaIn, thetaIn, 10);

 // Fill the rest of the circle uniformly.
 const hi = Math.max(thetaOut, thetaIn);
 const rem = TAU - 2 * hi;
 const remSteps = Math.max(24, Math.round((rem / TAU) * baseCount));
 for (let i = 1; i < remSteps; i++) {
  let ang = hi + (rem * i) / remSteps;
  if (ang > Math.PI) ang -= TAU;
  raw.push(ang);
 }

 // Keep exact boundary angles protected while deduplicating near-coincident samples.
 const exact = new Set([-thetaOut, thetaOut, -thetaIn, thetaIn]);
 raw.sort((a, b) => a - b);
 const angles = [];
 for (const a of raw) {
  if (!angles.length) { angles.push(a); continue; }
  const prev = angles[angles.length - 1];
  if (a - prev < 0.008) {
   if (exact.has(a) && !exact.has(prev)) angles[angles.length - 1] = a;
  } else {
   angles.push(a);
  }
 }
 // Avoid wrap-around collision near ±PI.
 if (angles.length > 2 && (angles[0] + TAU - angles[angles.length - 1]) < 0.008) {
  angles.pop();
 }

 const findNearest = target => {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < angles.length; i++) {
   const d = Math.abs(angles[i] - target);
   if (d < bestD) { bestD = d; best = i; }
  }
  return best;
 };

 return {
  angles,
  iOut0: findNearest(-thetaOut),
  iOut1: findNearest(thetaOut),
  iIn0: findNearest(-thetaIn),
  iIn1: findNearest(thetaIn)
 };
}

export function mouthpieceMesh(d, {smooth = false, assembled = false} = {}) {
 const s = mouthpieceSpec(d);
 const mb = createMeshBuilder();

 const thetaOut = Math.asin(Math.min(0.84, s.baseOuterHW / s.cupORBase));
 const thetaIn = Math.asin(Math.min(0.82, s.baseInnerHW / s.cupIR));
 const {angles, iOut0, iOut1, iIn0, iIn1} = buildMouthpieceAngles(thetaOut, thetaIn);
 const N = angles.length;
 const cosA = angles.map(a => Math.cos(a));
 const sinA = angles.map(a => Math.sin(a));

 const zOuterTop = s.zTaperStart;
 const zInnerTop = s.chamberFloorZ + s.windwayH;
 const zInnerBot = s.chamberFloorZ;
 const topOuterBevel = Math.min(0.35, s.cupWallTop * 0.14);
 const topInnerBevel = Math.min(0.5, s.cupWallTop * 0.22);
 const leadIn = Math.min(0.4, s.socketDepth * 0.12);

 // CCW revolved cross-section profile (r, z) of the mouthpiece cup.
 // Indices of the two ported vertical segments are marked explicitly.
 const profile = [
  [s.socketIR + leadIn, 0],
  [s.cupORBase - s.bottomChamferR, 0],
  [s.cupORBase, s.bottomChamferZ],             // idx 2 -> 3: outer vertical cylinder (blowpipe outer junction)
  [s.cupORBase, zOuterTop],
  [s.cupORTop, s.cupHeight - topOuterBevel],
  [s.cupORTop - topOuterBevel, s.cupHeight],
  [s.cupIR + topInnerBevel, s.cupHeight],
  [s.cupIR, s.cupHeight - topInnerBevel],
  [s.cupIR, zInnerTop],                        // idx 8 -> 9: inner chamber wall (windway entry port)
  [s.cupIR, zInnerBot],
  [s.innerOR, zInnerBot],
  [s.innerOR, s.totalH],
  [s.innerLipIR, s.totalH],
  [s.innerIR, s.boreFlareStartZ],
  [s.innerIR, s.socketDepth],
  [s.socketIR, s.socketDepth],
  [s.socketIR, leadIn]
 ];
 const P = profile.length;

 // Create vertex rings for all profile stations.
 const rings = profile.map(([r, z]) =>
  angles.map((_, i) => mb.addVertex(r * cosA[i], r * sinA[i], z))
 );

 // Blowpipe knee & angled tip geometry.
 const ca = Math.cos(s.blowAngle), sa = Math.sin(s.blowAngle);
 const tanA = Math.tan(s.blowAngle);
 const xKnee = s.cupORBase + 2.0;
 const zKneeBot = zInnerBot - s.blowWallV;
 const zMidKnee = 0.5 * (zInnerBot + zInnerTop);

 // Curved underside intersection of the angled blowpipe bottom plane with outer cylinder r = cupORBase.
 const outerCylBotZ = [];
 const outerCylBotVerts = [];
 for (let i = iOut0; i <= iOut1; i++) {
  const xc = s.cupORBase * cosA[i];
  const yc = s.cupORBase * sinA[i];
  const zNat = zKneeBot - (xKnee - xc) * tanA;
  const zb = Math.max(s.bottomChamferZ + 0.25, Math.min(zKneeBot, zNat));
  outerCylBotZ.push(zb);
  outerCylBotVerts.push(mb.addVertex(xc, yc, zb));
 }

 // Emit all revolved strips, skipping the exact blowpipe outer footprint (k=2) and inner port (k=8).
 for (let k = 0; k < P; k++) {
  const r0 = rings[k];
  const r1 = rings[(k + 1) % P];

  if (k === 2) {
   // Outer straight cylinder from z = bottomChamferZ to z = zOuterTop.
   for (let i = 0; i < N; i++) {
    const ni = (i + 1) % N;
    if (i >= iOut0 && i < iOut1) {
     // Only emit the solid strip BELOW the blowpipe underside curve.
     const b0 = outerCylBotVerts[i - iOut0];
     const b1 = outerCylBotVerts[i + 1 - iOut0];
     mb.addQuad(r0[i], r0[ni], b1, b0);
    } else if (ni === iOut0) {
     // Left neighbor of blowpipe footprint: split shared vertical edge at outerCylBotVerts[0] (no T-junction).
     const bL = outerCylBotVerts[0];
     mb.addTri(r0[i], r0[ni], bL);
     mb.addTri(r0[i], bL, r1[ni]);
     mb.addTri(r0[i], r1[ni], r1[i]);
    } else if (i === iOut1) {
     // Right neighbor of blowpipe footprint: split shared vertical edge at outerCylBotVerts[last] (no T-junction).
     const bR = outerCylBotVerts[outerCylBotVerts.length - 1];
     mb.addTri(r0[i], r0[ni], r1[ni]);
     mb.addTri(r0[i], r1[ni], bR);
     mb.addTri(bR, r1[ni], r1[i]);
    } else {
     mb.addQuad(r0[i], r0[ni], r1[ni], r1[i]);
    }
   }
   continue;
  }

  if (k === 8) {
   // Inner chamber cylinder from z = zInnerTop down to z = zInnerBot: leave exact windway port open.
   for (let i = 0; i < N; i++) {
    if (i >= iIn0 && i < iIn1) continue;
    const ni = (i + 1) % N;
    mb.addQuad(r0[i], r0[ni], r1[ni], r1[i]);
   }
   continue;
  }

  for (let i = 0; i < N; i++) {
   const ni = (i + 1) % N;
   mb.addQuad(r0[i], r0[ni], r1[ni], r1[i]);
  }
 }

 // Blowpipe tip end-face frame (perpendicular to the angled blowpipe axis).
 const xTipMid = xKnee + s.blowLength * ca;
 const zTipMid = zMidKnee + s.blowLength * sa;
 const ux = -sa, uz = ca; // unit normal pointing "up" from the angled blowpipe axis
 const hIn = s.windwayT * 0.5;
 const hOut = hIn + s.blowWallT;

 const tipOuterTopX = xTipMid + ux * hOut, tipOuterTopZ = zTipMid + uz * hOut;
 const tipInnerTopX = xTipMid + ux * hIn, tipInnerTopZ = zTipMid + uz * hIn;
 const tipInnerBotX = xTipMid - ux * hIn, tipInnerBotZ = zTipMid - uz * hIn;
 const tipOuterBotX = xTipMid - ux * hOut, tipOuterBotZ = zTipMid - uz * hOut;

 // --- Outer blowpipe shell (stitched to exact outer cylinder boundary iOut0..iOut1) ---
 const cylOutTop = [], kneeOutTop = [], tipOutTop = [];
 const cylOutBot = outerCylBotVerts;
 const kneeOutBot = [], tipOutBot = [];
 const outFrac = [];

 const yOutMax = Math.max(1e-6, s.cupORBase * Math.sin(thetaOut));
 for (let i = iOut0; i <= iOut1; i++) {
  const frac = (s.cupORBase * sinA[i]) / yOutMax; // -1 .. +1
  outFrac.push(frac);
  cylOutTop.push(rings[3][i]);
  kneeOutTop.push(mb.addVertex(xKnee, frac * s.baseOuterHW, zOuterTop));
  kneeOutBot.push(mb.addVertex(xKnee, frac * s.baseOuterHW, zKneeBot));
  tipOutTop.push(mb.addVertex(tipOuterTopX, frac * s.tipOuterHW, tipOuterTopZ));
  tipOutBot.push(mb.addVertex(tipOuterBotX, frac * s.tipOuterHW, tipOuterBotZ));
 }

 const nOut = cylOutTop.length - 1;
 for (let j = 0; j < nOut; j++) {
  // Top outer roof (+Z / +up normal)
  mb.addQuad(cylOutTop[j], kneeOutTop[j], kneeOutTop[j + 1], cylOutTop[j + 1]);
  mb.addQuad(kneeOutTop[j], tipOutTop[j], tipOutTop[j + 1], kneeOutTop[j + 1]);
  // Bottom outer underside (-Z / -up normal)
  mb.addQuad(cylOutBot[j], cylOutBot[j + 1], kneeOutBot[j + 1], kneeOutBot[j]);
  mb.addQuad(kneeOutBot[j], kneeOutBot[j + 1], tipOutBot[j + 1], tipOutBot[j]);
 }
 // Left outer side wall (y < 0, normal roughly -Y)
 mb.addQuad(cylOutBot[0], kneeOutBot[0], kneeOutTop[0], cylOutTop[0]);
 mb.addQuad(kneeOutBot[0], tipOutBot[0], tipOutTop[0], kneeOutTop[0]);
 // Right outer side wall (y > 0, normal roughly +Y)
 mb.addQuad(cylOutBot[nOut], cylOutTop[nOut], kneeOutTop[nOut], kneeOutBot[nOut]);
 mb.addQuad(kneeOutBot[nOut], kneeOutTop[nOut], tipOutTop[nOut], tipOutBot[nOut]);

 // --- Inner windway tunnel (stitched to exact inner chamber port iIn0..iIn1) ---
 // Normals point INTO the hollow air channel (outward from solid material).
 const cylInTop = [], kneeInTop = [], tipInTop = [];
 const cylInBot = [], kneeInBot = [], tipInBot = [];
 const inFrac = [];

 const yInMax = Math.max(1e-6, s.cupIR * Math.sin(thetaIn));
 for (let i = iIn0; i <= iIn1; i++) {
  const frac = (s.cupIR * sinA[i]) / yInMax; // -1 .. +1
  inFrac.push(frac);
  cylInTop.push(rings[8][i]);
  cylInBot.push(rings[9][i]);
  kneeInTop.push(mb.addVertex(xKnee, frac * s.baseInnerHW, zInnerTop));
  kneeInBot.push(mb.addVertex(xKnee, frac * s.baseInnerHW, zInnerBot));
  tipInTop.push(mb.addVertex(tipInnerTopX, frac * s.tipInnerHW, tipInnerTopZ));
  tipInBot.push(mb.addVertex(tipInnerBotX, frac * s.tipInnerHW, tipInnerBotZ));
 }

 const nIn = cylInTop.length - 1;
 for (let j = 0; j < nIn; j++) {
  // Inner ceiling (normal pointing DOWN into windway)
  mb.addQuad(cylInTop[j], cylInTop[j + 1], kneeInTop[j + 1], kneeInTop[j]);
  mb.addQuad(kneeInTop[j], kneeInTop[j + 1], tipInTop[j + 1], tipInTop[j]);
  // Inner floor (normal pointing UP into windway)
  mb.addQuad(cylInBot[j], kneeInBot[j], kneeInBot[j + 1], cylInBot[j + 1]);
  mb.addQuad(kneeInBot[j], tipInBot[j], tipInBot[j + 1], kneeInBot[j + 1]);
 }
 // Left inner side wall (y < 0, normal pointing +Y into windway)
 mb.addQuad(cylInBot[0], cylInTop[0], kneeInTop[0], kneeInBot[0]);
 mb.addQuad(kneeInBot[0], kneeInTop[0], tipInTop[0], tipInBot[0]);
 // Right inner side wall (y > 0, normal pointing -Y into windway)
 mb.addQuad(cylInBot[nIn], kneeInBot[nIn], kneeInTop[nIn], cylInTop[nIn]);
 mb.addQuad(kneeInBot[nIn], tipInBot[nIn], tipInTop[nIn], kneeInTop[nIn]);

 // --- Mouth tip rim end-face (normal pointing outward along +(ca, 0, sa)) ---
 // Fix: Ensure ring boundaries are joined with exact vertex indices
 mb.addZipper(tipOutTop, tipInTop, outFrac, inFrac, true);
 mb.addZipper(tipOutBot, tipInBot, outFrac, inFrac, false);
 mb.addTri(tipOutBot[0], tipInBot[0], tipInTop[0]);
 mb.addTri(tipOutBot[0], tipInTop[0], tipOutTop[0]);
 mb.addTri(tipOutBot[nOut], tipInTop[nIn], tipInBot[nIn]);
 mb.addTri(tipOutBot[nOut], tipOutTop[nOut], tipInTop[nIn]);

 const m = mb.build({smooth});
 if (assembled && d.cols?.length) {
  const [x0, y0] = d.cols[0];
  const inletZ = d.segments?.[0]?.voiceInlet ?? d.inlet;
  transformMesh(m, {x: x0, y: y0, z: inletZ - s.socketDepth, yaw: s.assemblyYaw});
 }
 return {...m, spec: s};
}

// Compute the exact upper-half contour (y >= 0, theta in [0, 45 deg]) of one smooth rounded-sector
// grille cutout for the membrane retaining ring (matching ring.stl's 4-window X-grille).
function grilleWindowUpperHalf(outerR, ribHalf) {
 const rHub = Math.min(2.4, Math.max(0.8, outerR * 0.16));
 const rCor = Math.min(2.0, Math.max(0.7, outerR * 0.13));
 const v = ribHalf + rCor;
 const rad = outerR - rCor;
 if (rad <= v + 0.6) return null;

 const u = Math.sqrt(rad * rad - v * v);
 const cxCor = (u + v) * Math.SQRT1_2;
 const cyCor = (u - v) * Math.SQRT1_2;
 const phiOut = Math.atan2(cyCor, cxCor);
 if (phiOut <= 0.04) return null;

  // The hub fillet and rim fillet meet the same rib edge, x - y = sqrt(2) * ribHalf.
  const cxHub = (ribHalf + rHub) * Math.SQRT2;
 const xMin = cxHub - rHub;
 if (xMin >= cxCor - rCor * 0.2) return null;

 const pts = [];
 // 1. Hub fillet arc from angle PI (on +X axis) down to 3*PI/4 (tangent to upper +45° rib edge).
 const hubSteps = 7;
 for (let i = 0; i <= hubSteps; i++) {
  const a = Math.PI - (Math.PI * 0.25) * (i / hubSteps);
  pts.push([cxHub + rHub * Math.cos(a), rHub * Math.sin(a)]);
 }
 // 2. Upper corner fillet arc from angle 3*PI/4 (tangent to upper rib edge) down to phiOut (tangent to outer circle).
 const corSteps = 7;
 for (let i = 0; i <= corSteps; i++) {
  const a = Math.PI * 0.75 + (phiOut - Math.PI * 0.75) * (i / corSteps);
  pts.push([cxCor + rCor * Math.cos(a), cyCor + rCor * Math.sin(a)]);
 }
 // 3. Outer circular arc from phiOut down to 0 (ending on +X axis at (outerR, 0)).
 const arcSteps = 8;
 for (let i = 1; i <= arcSteps; i++) {
  const a = phiOut * (1 - i / arcSteps);
  pts.push([outerR * Math.cos(a), outerR * Math.sin(a)]);
 }
 return pts;
}

export function membraneCapMesh(d, {smooth = false, assembled = false} = {}) {
 const s = mouthpieceSpec(d);
 const mb = createMeshBuilder();

 // Print orientation: flat X-grille face at z = 0, Morse-taper bore & flared grip skirt upward (zero supports).
 const quadSegs = 24;
 const N = quadSegs * 4;
 const angles = Array.from({length: N}, (_, i) => (i / N) * TAU);
 const cosA = angles.map(a => Math.cos(a));
 const sinA = angles.map(a => Math.sin(a));

 const topOuterBevel = Math.min(0.45, s.skirtFlare * 0.25);
 const flareLipZ = Math.max(s.capFlareStartZ + 0.6, s.capHeight - 0.9);
 const flareTopZ = Math.max(flareLipZ + 0.2, s.capHeight - topOuterBevel);

 // Upper revolved shell profile (CCW in r-z) from outer base (z=0) up to flared rim,
 // across top, down the matching Morse-taper bore to the inner grille shoulder (z = grilleThickness).
 const profile = [
  [s.capOR, 0],
  [s.capOR, s.capFlareStartZ],
  [s.capFlareMaxR, flareLipZ],
  [s.capFlareMaxR, flareTopZ],
  [s.capFlareMaxR - topOuterBevel, s.capHeight],
  [s.capIRBottom, s.capHeight],
  [s.capIRTop, s.boreStepZ],
  [s.grilleLipIR, s.grilleThickness]
 ];

 const rings = profile.map(([r, z]) =>
  angles.map((_, i) => mb.addVertex(r * cosA[i], r * sinA[i], z))
 );

 // Revolved shell walls (open at bottom z=0 r=capOR and inner shoulder z=grilleThickness r=grilleLipIR).
 for (let k = 0; k < profile.length - 1; k++) {
  const r0 = rings[k], r1 = rings[k + 1];
  for (let i = 0; i < N; i++) {
   const ni = (i + 1) % N;
   mb.addQuad(r0[i], r0[ni], r1[ni], r1[i]);
  }
 }

 // Flat solid annulus on print bed (z = 0) between r = grilleLipIR and r = capOR.
 const bedLipRing = angles.map((_, i) => mb.addVertex(s.grilleLipIR * cosA[i], s.grilleLipIR * sinA[i], 0));
 const bedOuterRing = rings[0];
 for (let i = 0; i < N; i++) {
  const ni = (i + 1) % N;
  // Normal points -Z (down onto print bed).
  mb.addQuad(bedLipRing[i], bedLipRing[ni], bedOuterRing[ni], bedOuterRing[i]);
 }

 // Flat X-grille disc inside r = grilleLipIR for z in [0, grilleThickness].
 const holeOuterR = s.grilleLipIR - 0.16;
 const halfCurve = grilleWindowUpperHalf(holeOuterR, s.capRibHalf);

 if (halfCurve) {
  // Build one 45-degree half-quadrant simple polygon (theta in [0, PI/4]).
  const halfSteps = quadSegs / 2; // 12 exact arc segments from 0 to PI/4
  const poly2D = [[0, 0]];
  for (let i = 0; i < halfCurve.length; i++) poly2D.push(halfCurve[i]);
  // Include both endpoints so the mirrored faces share every edge of the revolved rings.
  for (let i = 0; i <= halfSteps; i++) {
   poly2D.push([s.grilleLipIR * cosA[i], s.grilleLipIR * sinA[i]]);
  }
  const halfTris = triangulateSimple2D(poly2D);

  // Full closed window loop in one quadrant (CCW around the opening).
  const fullWindow = [];
  for (let i = halfCurve.length - 1; i >= 0; i--) fullWindow.push(halfCurve[i]);
  for (let i = 1; i < halfCurve.length - 1; i++) fullWindow.push([halfCurve[i][0], -halfCurve[i][1]]);

  const topZ = s.grilleThickness;
  for (let q = 0; q < 4; q++) {
   const rot = q * Math.PI * 0.5;
   const cr = Math.cos(rot), sr = Math.sin(rot);
   const rotPt = ([x, y]) => [x * cr - y * sr, x * sr + y * cr];

   // Emit both mirrored halves of the quadrant on top (z = topZ, +Z) and bottom (z = 0, -Z).
   for (const signY of [1, -1]) {
    const vTop = poly2D.map(([x, y]) => {
     const [rx, ry] = rotPt([x, y * signY]);
     return mb.addVertex(rx, ry, topZ);
    });
    const vBot = poly2D.map(([x, y]) => {
     const [rx, ry] = rotPt([x, y * signY]);
     return mb.addVertex(rx, ry, 0);
    });
    for (const [a, b, c] of halfTris) {
     if (signY > 0) {
      mb.addTri(vTop[a], vTop[b], vTop[c]);
      mb.addTri(vBot[a], vBot[c], vBot[b]);
     } else {
      mb.addTri(vTop[a], vTop[c], vTop[b]);
      mb.addTri(vBot[a], vBot[b], vBot[c]);
     }
    }
   }

   // Vertical walls lining each rounded-sector grille cutout (normals point INWARD into the cutout).
   const wTop = fullWindow.map(p => {
    const [rx, ry] = rotPt(p);
    return mb.addVertex(rx, ry, topZ);
   });
   const wBot = fullWindow.map(p => {
    const [rx, ry] = rotPt(p);
    return mb.addVertex(rx, ry, 0);
   });
   const M = fullWindow.length;
   for (let i = 0; i < M; i++) {
    const ni = (i + 1) % M;
    mb.addQuad(wBot[i], wTop[i], wTop[ni], wBot[ni]);
   }
  }
 } else {
  // Fallback solid end disc for tiny diameters where cutouts cannot fit.
  const cTop = mb.addVertex(0, 0, s.grilleThickness);
  const cBot = mb.addVertex(0, 0, 0);
  const topLipRing = rings[profile.length - 1];
  for (let i = 0; i < N; i++) {
   const ni = (i + 1) % N;
   mb.addTri(cTop, topLipRing[i], topLipRing[ni]);
   mb.addTri(cBot, bedLipRing[ni], bedLipRing[i]);
  }
 }

 const m = mb.build({smooth});
 if (assembled && d.cols?.length) {
  const [x0, y0] = d.cols[0];
  const inletZ = d.segments?.[0]?.voiceInlet ?? d.inlet;
  // Flip right-side up (grille on top) and seat onto the Morse-taper cup rim.
  const topZ = inletZ - s.socketDepth + s.totalH + s.grilleThickness + 0.6;
  transformMesh(m, {
   x: x0,
   y: y0,
   z: topZ - s.capHeight,
   yaw: s.assemblyYaw,
   flipZ: true,
   flipHeight: s.capHeight
  });
 }
 return {...m, spec: s};
}
