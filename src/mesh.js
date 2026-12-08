import {t} from './i18n.js';
import {roofDistanceAtSlope, upperArchSupport} from './fdm.js';
// Implicit union of swept tube and rounded convex plinth, minus continuous bore.
import {hull, hullDistance, boreGroups, partitionDistance} from './layout.js';

// Face-consistent marching cubes: contours on shared faces are identical,
// including saddle cases. Unlike tetrahedral extraction, there are no
// diagonal grid-edge vertices or redundant triangles on straight sections.
const bits = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
const cubeEdges = [[0, 1], [1, 3], [2, 3], [0, 2], [4, 5], [5, 7], [6, 7], [4, 6], [0, 4], [1, 5], [2, 6], [3, 7]];
const edgeA = new Int8Array(cubeEdges.map(e => e[0]));
const edgeB = new Int8Array(cubeEdges.map(e => e[1]));
const edgeIndex = Array.from({length: 8}, () => new Int8Array(8).fill(-1));
for (const [i, [a, b]] of cubeEdges.entries()) edgeIndex[a][b] = edgeIndex[b][a] = i;
const faces = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]
 .map(v => ({v, e: v.map((a, i) => edgeIndex[a][v[(i + 1) % 4]])}));

// Precompute static contour loops for all non-saddle marching cubes masks.
const isSaddleMask = new Uint8Array(256);
const staticLoops = new Array(256);

function linksFor(values, mask, links) {
 links.fill(-1);
 for (let f = 0; f < 6; f++) {
  const {v, e} = faces[f];
  const m0 = (mask >> v[0]) & 1, m1 = (mask >> v[1]) & 1, m2 = (mask >> v[2]) & 1, m3 = (mask >> v[3]) & 1;
  const count = (m0 ^ m1) + (m1 ^ m2) + (m2 ^ m3) + (m3 ^ m0);
  if (count === 0) continue;

  let centerInside = false;
  if (count === 4) {
   const q = values[v[0]] * values[v[2]] - values[v[1]] * values[v[3]];
   centerInside = q === 0
    ? (values[v[0]] + values[v[1]] + values[v[2]] + values[v[3]]) < 0
    : values[v[q > 0 ? 0 : 1]] < 0;
  }

  for (let i = 0; i < 4; i++) {
   if ((mask & (1 << v[i])) || !(mask & (1 << v[(i + 1) % 4]))) continue;
   if (count === 4) {
    links[e[i]] = e[(i + (centerInside ? 3 : 1)) % 4];
    continue;
   }
   for (let j = 1; j < 4; j++) {
    const k = (i + j) % 4;
    if ((mask & (1 << v[k])) && !(mask & (1 << v[(k + 1) % 4]))) {
     links[e[i]] = e[k];
     break;
    }
   }
  }
 }
}

{
 const dummyValues = new Float64Array(8);
 const tmpLinks = new Int8Array(12);
 for (let mask = 1; mask < 255; mask++) {
  let saddle = false;
  for (let f = 0; f < 6; f++) {
   const v = faces[f].v;
   const m0 = (mask >> v[0]) & 1, m1 = (mask >> v[1]) & 1, m2 = (mask >> v[2]) & 1, m3 = (mask >> v[3]) & 1;
   if ((m0 ^ m1) + (m1 ^ m2) + (m2 ^ m3) + (m3 ^ m0) === 4) {
    saddle = true;
    break;
   }
  }
  if (saddle) {
   isSaddleMask[mask] = 1;
   continue;
  }
  linksFor(dummyValues, mask, tmpLinks);
  const loops = [];
  for (let e = 0; e < 12; e++) {
   if (tmpLinks[e] < 0) continue;
   const loop = [];
   let q = e;
   do {
    loop.push(q);
    const next = tmpLinks[q];
    tmpLinks[q] = -1;
    q = next;
   } while (q !== e && q >= 0 && loop.length < 13);
   loops.push(new Int8Array(loop));
  }
  staticLoops[mask] = loops;
 }
}

function triQuality(ax, ay, az, bx, by, bz, cx, cy, cz) {
 const ux = bx - ax, uy = by - ay, uz = bz - az;
 const vx = cx - ax, vy = cy - ay, vz = cz - az;
 const wx = cx - bx, wy = cy - by, wz = cz - bz;
 const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
 const area = Math.sqrt(nx * nx + ny * ny + nz * nz);
 const lenSq = ux * ux + uy * uy + uz * uz + vx * vx + vy * vy + vz * vz + wx * wx + wy * wy + wz * wz;
 return area / (lenSq || 1);
}

// Growable flat vertex pool for slab edge caching: stride 6 floats per vertex [x, y, z, nx, ny, nz].
function createPool(initialVerts) {
 return {data: new Float32Array(initialVerts * 6), count: 0};
}

function ensurePool(pool, neededVerts) {
 if (neededVerts * 6 <= pool.data.length) return;
 let cap = pool.data.length;
 while (cap < neededVerts * 6) cap *= 2;
 const next = new Float32Array(cap);
 next.set(pool.data);
 pool.data = next;
}

export function mesh(d, h = 0.5, {compress = true, smooth = false, refine = true, field} = {}) {
 const {p, bounds, inlet, bottom, outletRelief} = d;
 const segments = d.bodySegments ?? d.segments;
 if (!Number.isFinite(h) || h < 0.1 || h > 2 || h > p.wall / 1.1 + 1e-10) {
  throw Error(t("The mesh step is too large for the wall thickness or outside the supported range."));
 }

 const pad = 3 * h;
 const ox = bounds[0] - pad + 0.137 * h;
 const oy = bounds[2] - pad + 0.271 * h;
 const oz = -pad + 0.381 * h;
 const nx = Math.ceil((bounds[1] - ox + pad) / h) + 1;
 const ny = Math.ceil((bounds[3] - oy + pad) / h) + 1;
 const fullNZ = Math.ceil((inlet - oz + pad) / h) + 1;
 const ro = p.outer * 0.5, ri = p.a, R = p.R;
 const turnOuter = segments.some(s => s.kind === 'turn') ? (p.turnOuter ?? ro) : ro;
 const stride = nx * ny;

 // Only two XY planes reside in memory. Long constant-section straight
 // regions need a single extrusion slab; bends, mouths and the seat use
 // the full isotropic resolution. No global voxel-count memory cliff.
 const dense = new Uint8Array(fullNZ);
 function band(a, b, margin) {
  const lo = Math.max(0, Math.floor((a - margin - oz) / h));
  const hi = Math.min(fullNZ - 1, Math.ceil((b + margin - oz) / h));
  if (hi >= lo) dense.fill(1, lo, hi + 1);
 }

 band(0, 0, 3 * h);
 band(inlet, inlet, 3 * h);
 if (d.cols.length > 1) band(bottom + 0.5, bottom + 0.5, 3 * h);
 for (const s of segments) {
  if (s.kind === 'line') {
   const r = Math.max(ro, p.seatResolved * 0.5) + 2 * h;
   band(s.z0, s.z0, r);
   band(s.z1, s.z1, r);
   if (s.tenonZ !== undefined) band(s.tenonBoreZ - s.tenonTaper, s.tenonZ, 3 * h);
   if (s.first) band((s.voiceInlet ?? inlet) - p.joint, s.voiceInlet ?? inlet, 3 * h);
  } else {
   band(s.z + (s.sign < 0 ? -R : 0), s.z + (s.sign > 0 ? R : 0), turnOuter + 2 * h);
  }
 }
 for (const q of d.holes || []) band(q.z, q.z, q.diameter * 0.5 + 3 * h);
 for (const q of d.bundles || []) {
  band(q.z0, q.z0, 3 * h);
  band(q.z1, q.z1, 3 * h);
 }

 const levels = [];
 for (let k = 0; k < fullNZ;) {
  levels.push(k);
  let next = k + 1;
  if (compress && !dense[k]) while (next < fullNZ - 1 && !dense[next] && !dense[next + 1]) next++;
  k = next;
 }
 const nz = levels.length;
 const zAt = k => oz + levels[k] * h;
 if (stride * nz > 180_000_000 || stride > 3_000_000) {
  throw Error(t("The mesh is too large. Choose a coarser STL step or reduce the print dimensions."));
 }

 const range = (min, max, o, n) => [Math.max(0, Math.floor((min - o) / h)), Math.min(n - 1, Math.ceil((max - o) / h))];
 const separate = Boolean((p.denseTrim && d.n > 1) || (p.denseTrim && d.drone?.n > 1));
 const groups = separate ? boreGroups(segments) : null;
 const shapedPartition = separate && p.fdm;
 const shapedInner = shapedPartition ? new Float32Array(stride) : null;
 const groupReach = 4 * h + p.wall + (shapedPartition ? turnOuter - ro : 0);
 const firstGroup = separate ? new Int16Array(stride) : null;
 const secondGroup = separate ? new Int16Array(stride) : null;
 const second = separate ? new Float32Array(stride) : null;

 // Build structured primitives with precomputed bounds for both fast slice rasterization
 // and exact analytical point queries along crossing edges.
 const primitives = [];
 const seatR = p.seatResolved * 0.5;
 const transDenom = Math.max(p.transitionResolved, 1e-8);
 const roofSlope = Math.tan(p.fdmAngle * Math.PI / 180);
 const wall = p.wall;
 const fdmOn = p.fdm;

 for (let si = 0; si < segments.length; si++) {
  const s = segments[si];
  const group = groups?.[si] || null;
  const r = Math.max(s.kind === 'turn' || shapedPartition ? turnOuter : ro, seatR) + 4 * h + (separate ? wall : 0);
  if (s.kind === 'line') {
   const low = s.stopped ? 0 : Math.min(s.z0, s.z1), high = Math.max(s.z0, s.z1), voiceInlet = s.voiceInlet ?? inlet;
   const x0 = s.x - r, x1 = s.x + r, y0 = s.y - r, y1 = s.y + r, z0 = low - r, z1 = high + r;
   primitives.push({
    kind: 0, s, low, high, voiceInlet, first: s.first, sx: s.x, sy: s.y,
    x0, x1, y0, y1, z0, z1, ix: range(x0, x1, ox, nx), iy: range(y0, y1, oy, ny), group
   });
  } else {
   const rx = R * Math.abs(s.ux) + r, ry = R * Math.abs(s.uy) + r;
   const x0 = s.x - rx, x1 = s.x + rx, y0 = s.y - ry, y1 = s.y + ry;
   const z0 = s.z + (s.sign < 0 ? -R : 0) - r, z1 = s.z + (s.sign > 0 ? R : 0) + r;
   primitives.push({
    kind: 1, s, sx: s.x, sy: s.y, sz: s.z, ux: s.ux, uy: s.uy, sign: s.sign,
    x0, x1, y0, y1, z0, z1, ix: range(x0, x1, ox, nx), iy: range(y0, y1, oy, ny), group
   });
  }
 }

 let plinth = null, plinthHull = null;
 if (d.cols.length > 1) {
  plinthHull = hull(d.cols);
  plinth = new Float32Array(stride);
  for (let j = 0; j < ny; j++) {
   const y = oy + j * h;
   const row = j * nx;
   for (let i = 0; i < nx; i++) plinth[row + i] = hullDistance(plinthHull, ox + i * h, y) - ro - 0.05;
  }
 }
 const reliefX = outletRelief ? range(outletRelief.x - outletRelief.radius - 4 * h, outletRelief.x + outletRelief.radius + 4 * h, ox, nx) : null;
 const reliefY = outletRelief ? range(outletRelief.y - outletRelief.radius - 4 * h, outletRelief.y + outletRelief.radius + 4 * h, oy, ny) : null;

 function tenonExterior(dist, z, s, radius) {
  return Math.min(Math.max(dist - radius, z - s.tenonZ), dist - s.tenonOuter);
 }

 function tenonBoreRadius(z, s) {
  return s.tenonInner + Math.max(0, Math.min(s.tenonTaper, s.tenonBoreZ - z));
 }

 const bundles = (d.bundles || []).map(q => {
  const planar = new Float32Array(stride);
  for (let j = 0; j < ny; j++) {
   const y = oy + j * h;
   const row = j * nx;
   for (let i = 0; i < nx; i++) planar[row + i] = hullDistance(q.hull, ox + i * h, y);
  }
  return {...q, planar};
 });

 const joins = (d.joins || []).map(q => {
  const planar = new Float32Array(stride).fill(Infinity);
  let minI = nx, maxI = -1, minJ = ny, maxJ = -1;
  for (const [a, b] of q.edges) {
   const r = q.radius + 4 * h;
   const [ix0, ix1] = range(Math.min(a[0], b[0]) - r, Math.max(a[0], b[0]) + r, ox, nx);
   const [iy0, iy1] = range(Math.min(a[1], b[1]) - r, Math.max(a[1], b[1]) + r, oy, ny);
   if (ix0 < minI) minI = ix0;
   if (ix1 > maxI) maxI = ix1;
   if (iy0 < minJ) minJ = iy0;
   if (iy1 > maxJ) maxJ = iy1;
   for (let j = iy0; j <= iy1; j++) {
    const y = oy + j * h, row = j * nx;
    for (let i = ix0; i <= ix1; i++) {
     const dVal = hullDistance([a, b], ox + i * h, y);
     if (dVal < planar[row + i]) planar[row + i] = dVal;
    }
   }
  }
  return {...q, planar, minI, maxI, minJ, maxJ};
 });

 // In a fused dense cluster, fill interstitial material pockets only where
 // the actual swept exterior surrounds them in this XY slice.
 const closePockets = p.layout === 'dense' && p.actualGap < -0.1 && d.cols.length > 1;
 const visited = closePockets ? new Uint8Array(stride) : null;
 const queue = closePockets ? new Int32Array(stride) : null;
 const pocketA = closePockets ? new Uint8Array(stride) : null;
 const pocketB = closePockets ? new Uint8Array(stride) : null;

 function fillOuterPockets(outer, pocketMask) {
  visited.fill(0);
  pocketMask.fill(0);
  let head = 0, tail = 0;
  for (let i = 0; i < nx; i++) {
   if (outer[i] >= 0) { visited[i] = 1; queue[tail++] = i; }
   const bi = (ny - 1) * nx + i;
   if (!visited[bi] && outer[bi] >= 0) { visited[bi] = 1; queue[tail++] = bi; }
  }
  for (let j = 1; j < ny - 1; j++) {
   const li = j * nx, riIdx = li + nx - 1;
   if (!visited[li] && outer[li] >= 0) { visited[li] = 1; queue[tail++] = li; }
   if (!visited[riIdx] && outer[riIdx] >= 0) { visited[riIdx] = 1; queue[tail++] = riIdx; }
  }
  while (head < tail) {
   const idx = queue[head++];
   const x = idx % nx;
   if (x > 0 && !visited[idx - 1] && outer[idx - 1] >= 0) { visited[idx - 1] = 1; queue[tail++] = idx - 1; }
   if (x < nx - 1 && !visited[idx + 1] && outer[idx + 1] >= 0) { visited[idx + 1] = 1; queue[tail++] = idx + 1; }
   if (idx >= nx && !visited[idx - nx] && outer[idx - nx] >= 0) { visited[idx - nx] = 1; queue[tail++] = idx - nx; }
   if (idx < stride - nx && !visited[idx + nx] && outer[idx + nx] >= 0) { visited[idx + nx] = 1; queue[tail++] = idx + nx; }
  }
  const minNeg = h * 0.001;
  for (let i = 0; i < stride; i++) {
   if (outer[i] >= 0 && !visited[i]) {
    const v = outer[i];
    outer[i] = -(v < minNeg ? minNeg : v > h ? h : v);
    pocketMask[i] = 1;
   }
  }
 }

 const inner = new Float32Array(stride);
 const aPlane = new Float32Array(stride), bPlane = new Float32Array(stride);
 const holes = d.holes || [];
 const lip = Math.min(0.55, wall * 0.3);
 const inv4Lip = 1 / (4 * lip);

 // Precompute hole bounds & drill lengths.
 const holeData = holes.map(q => {
  const hr = q.diameter * 0.5;
  const end = ro + hr + 2;
  const r = hr + lip + 4 * h;
  const x1 = q.x + end * q.ux, y1 = q.y + end * q.uy;
  return {
   q, hr, end, r,
   qx: q.x, qy: q.y, qz: q.z, ux: q.ux, uy: q.uy,
   ix: range(Math.min(q.x, x1) - r, Math.max(q.x, x1) + r, ox, nx),
   iy: range(Math.min(q.y, y1) - r, Math.max(q.y, y1) + r, oy, ny)
  };
 });

 function holeFieldFast(hd, x, y, z) {
  const dx = x - hd.qx, dy = y - hd.qy, dz = z - hd.qz;
  let t = dx * hd.ux + dy * hd.uy;
  if (t < 0) t = 0;
  else if (t > hd.end) t = hd.end;
  const rx = dx - t * hd.ux, ry = dy - t * hd.uy;
  return hd.hr - Math.sqrt(rx * rx + ry * ry + dz * dz);
 }

 function subtractDrill(body, cut) {
  const diff = body - cut;
  const ad = diff < 0 ? -diff : diff;
  const t = lip - ad;
  const mx = body > cut ? body : cut;
  return t > 0 ? mx + t * t * inv4Lip : mx;
 }

 // Exact continuous analytical SDF evaluator at an arbitrary 3D point (x, y, z)
 // over a pre-filtered primitive list `prims` of length `primCount`.
 let slabPrims = primitives;
 let slabBundles = bundles;
 let slabJoins = joins;
 let slabHoles = holeData;
 let slabPlinth = Boolean(plinthHull);
 const localPrims = new Array(primitives.length);
 const pointGroups = shapedPartition ? new Int16Array(primitives.length) : null;
 const pointBores = shapedPartition ? new Float64Array(primitives.length) : null;

 function filterLocalPrims(x0, x1, y0, y1) {
  let count = 0;
  for (let i = 0; i < slabPrims.length; i++) {
   const pr = slabPrims[i];
   if (x1 >= pr.x0 && x0 <= pr.x1 && y1 >= pr.y0 && y0 <= pr.y1) localPrims[count++] = pr;
  }
  return count;
 }

 function evalPoint(x, y, z, prims, primCount, includeHoles) {
  if (field) return field(x, y, z);
  let outVal = 4 * h;
  let inVal = separate ? groupReach : 4 * h;
  let fg = -1, sg = -1, secVal = groupReach;

  for (let pi = 0; pi < primCount; pi++) {
   const pr = prims[pi];
   if (z < pr.z0 || z > pr.z1 || x < pr.x0 || x > pr.x1 || y < pr.y0 || y > pr.y1) {
    if (shapedPartition) pointGroups[pi] = -1;
    continue;
   }
   const g = pr.group ? pr.group(z) : -1;

   let vOut, vIn, vShaped;
   if (pr.kind === 0) {
    const axial = z < pr.low ? pr.low - z : z > pr.high ? z - pr.high : 0;
    const dx = x - pr.sx, dy = y - pr.sy;
    const dist = Math.sqrt(dx * dx + dy * dy + axial * axial);
    let r0 = ro;
    if (pr.first) {
     let t = (pr.voiceInlet - z - p.seatLength) / transDenom;
     if (t < 0) t = 0; else if (t > 1) t = 1;
     r0 = seatR + (ro - seatR) * t;
    }
    const zo = z - pr.voiceInlet;
    const stepped = pr.s.tenonZ !== undefined;
    const dOut = stepped ? tenonExterior(dist, z, pr.s, r0) : dist - r0;
    vOut = dOut > zo ? dOut : zo;
    vIn = stepped ? dist - tenonBoreRadius(z, pr.s) : dOut + wall;
    if (pr.s.stopped) vIn = Math.max(vIn, pr.s.z1 - z);
    if (shapedPartition) {
     vShaped = dist - r0 + wall;
     if (pr.s.stopped) vShaped = Math.max(vShaped, pr.s.z1 - z);
    }
   } else {
    const dx = x - pr.sx, dy = y - pr.sy;
    const u = dx * pr.ux + dy * pr.uy;
    const v = -dx * pr.uy + dy * pr.ux;
    const w = (z - pr.sz) * pr.sign;
    let dist;
    if (w >= 0) {
     const rho = Math.sqrt(u * u + w * w);
     const dr = rho - R;
     dist = Math.sqrt(dr * dr + v * v);
     if (fdmOn && w > 0) {
      const shaped = roofDistanceAtSlope(v, dr * pr.sign, ri, roofSlope * Math.min(1, w / rho));
      let mo = dist - ro;
      const shW = shaped - wall;
      if (shW < mo) mo = shW;
      if (pr.sign > 0) {
       const sup = upperArchSupport(u, v, w, R, ro);
       if (sup < mo) mo = sup;
      }
      vOut = mo;
      vIn = shapedPartition ? (dist - ri) : shaped;
      vShaped = shaped;
     } else {
      vOut = dist - ro;
      vIn = dist - ri;
      if (shapedPartition) {
       const au = Math.abs(u) - R;
       vShaped = Math.sqrt(au * au + v * v + w * w) - ri;
      }
     }
    } else {
     const au = (u < 0 ? -u : u) - R;
     dist = Math.sqrt(au * au + v * v + w * w);
     vOut = dist - ro;
     vIn = dist - ri;
     vShaped = vIn;
     // Flat-ended return. Rounded endpoint caps would overrun the shoulder
     // of the narrow tenon and intrude into the fixed socket.
     if (pr.s.moving) {
      vOut = Math.max(vOut, -w);
      vIn = Math.max(vIn, -w);
     }
    }
   }

   if (shapedPartition) {
    pointGroups[pi] = g;
    pointBores[pi] = vShaped;
   }
   if (vOut < outVal) outVal = vOut;
   if (!separate) {
    if (vIn < inVal) inVal = vIn;
   } else if (g >= 0) {
    if (fg === g) {
     if (vIn < inVal) inVal = vIn;
    } else if (sg === g) {
     if (vIn < secVal) {
      secVal = vIn;
      if (secVal < inVal) {
       const tv = inVal, tg = fg;
       inVal = secVal; fg = sg; secVal = tv; sg = tg;
      }
     }
    } else if (vIn < secVal) {
     secVal = vIn; sg = g;
     if (secVal < inVal) {
      const tv = inVal, tg = fg;
      inVal = secVal; fg = sg; secVal = tv; sg = tg;
     }
    }
   }
  }

  if (shapedPartition) {
   let shIn = 4 * h;
   // The round distances pick the groups. Reuse the shaped distances from
   // the outer-wall pass once the innermost round group is known.
   if (fg >= 0) {
    for (let pi = 0; pi < primCount; pi++) {
     if (pointGroups[pi] === fg && pointBores[pi] < shIn) shIn = pointBores[pi];
    }
   }
   inVal = sg >= 0 ? Math.max(shIn, (wall - (secVal - inVal)) * 0.5) : shIn;
  } else if (separate && sg >= 0) {
   inVal = partitionDistance(inVal, secVal, wall);
  }

  if (slabPlinth && z <= bottom + 0.5 + 4 * h) {
   const pv = Math.max(hullDistance(plinthHull, x, y) - ro - 0.05, -z, z - bottom - 0.5);
   if (pv < outVal) outVal = pv;
  }
  for (let bi = 0; bi < slabBundles.length; bi++) {
   const q = slabBundles[bi];
   if (z >= q.z0 - 4 * h && z <= q.z1 + 4 * h) {
    const bv = Math.max(hullDistance(q.hull, x, y), q.z0 - z, z - q.z1);
    if (bv < outVal) outVal = bv;
   }
  }
  for (let ji = 0; ji < slabJoins.length; ji++) {
   const q = slabJoins[ji];
   const axial = z < q.z0 ? q.z0 - z : z > q.z1 ? z - q.z1 : 0;
   if (axial >= q.radius + 4 * h) continue;
   let minD = Infinity;
   for (let ei = 0; ei < q.edges.length; ei++) {
    const edge = q.edges[ei];
    const ax = edge[0][0], ay = edge[0][1], bx = edge[1][0], by = edge[1][1];
    const ux = bx - ax, uy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * ux + (y - ay) * uy) / (ux * ux + uy * uy || 1)));
    const dx = x - ax - t * ux, dy = y - ay - t * uy;
    const d2 = dx * dx + dy * dy;
    if (d2 < minD) minD = d2;
   }
   const jv = Math.sqrt(minD + axial * axial) - q.radius;
   if (jv < outVal) outVal = jv;
  }

  let val = Math.max(outVal, -inVal, -z, z - inlet);
  if (outletRelief) val = Math.max(val, outletRelief.radius - Math.hypot(x - outletRelief.x, y - outletRelief.y));
  if (includeHoles && slabHoles.length) {
   for (let hi = 0; hi < slabHoles.length; hi++) {
    const hd = slabHoles[hi];
    if (Math.abs(z - hd.qz) > hd.r) continue;
    val = subtractDrill(val, holeFieldFast(hd, x, y, z));
   }
  }
  return val;
 }

 function fill(z, outer, pocketMask) {
  if (field) {
   const epsilon = h * 0.00015;
   for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
     const value = field(ox + i * h, oy + j * h, z);
     outer[j * nx + i] = Math.abs(value) < epsilon ? (value < 0 ? -epsilon : epsilon) : value;
    }
   }
   return;
  }
  outer.fill(4 * h);
  inner.fill(separate ? groupReach : 4 * h);
  if (separate) {
   firstGroup.fill(-1);
   secondGroup.fill(-1);
   second.fill(groupReach);
  }

  // Pass 1: rasterize all tube and bend primitives with slice-hoisted Z math.
  for (let pi = 0; pi < primitives.length; pi++) {
   const pr = primitives[pi];
   if (z < pr.z0 || z > pr.z1) continue;
   const g = pr.group ? pr.group(z) : -1;
   const i0 = pr.ix[0], i1 = pr.ix[1], j0 = pr.iy[0], j1 = pr.iy[1];

   if (pr.kind === 0) {
    const axial = z < pr.low ? pr.low - z : z > pr.high ? z - pr.high : 0;
    const axial2 = axial * axial;
    let r0 = ro;
    if (pr.first) {
     let t = (pr.voiceInlet - z - p.seatLength) / transDenom;
     if (t < 0) t = 0; else if (t > 1) t = 1;
     r0 = seatR + (ro - seatR) * t;
    }
    const zCut = z - pr.voiceInlet;
    const sx = pr.sx, sy = pr.sy;
    const stepped = pr.s.tenonZ !== undefined;
    const innerRadius = stepped ? tenonBoreRadius(z, pr.s) : r0 - wall;

    for (let j = j0; j <= j1; j++) {
     const dy = oy + j * h - sy, dy2 = dy * dy + axial2;
     let id = j * nx + i0;
     let dx = ox + i0 * h - sx;
     for (let i = i0; i <= i1; i++, id++, dx += h) {
      const dist = Math.sqrt(dx * dx + dy2);
      const dOut = stepped ? tenonExterior(dist, z, pr.s, r0) : dist - r0;
      const oVal = dOut > zCut ? dOut : zCut;
      if (oVal < outer[id]) outer[id] = oVal;
      let iVal = stepped ? dist - innerRadius : dOut + wall;
      if (pr.s.stopped) iVal = Math.max(iVal, pr.s.z1 - z);
      if (!separate) {
       if (iVal < inner[id]) inner[id] = iVal;
      } else if (g >= 0) {
       if (firstGroup[id] === g) {
        if (iVal < inner[id]) inner[id] = iVal;
       } else if (secondGroup[id] === g) {
        if (iVal < second[id]) {
         second[id] = iVal;
         if (iVal < inner[id]) {
          const ov = inner[id], og = firstGroup[id];
          inner[id] = iVal; firstGroup[id] = g; second[id] = ov; secondGroup[id] = og;
         }
        }
       } else if (iVal < second[id]) {
        second[id] = iVal; secondGroup[id] = g;
        if (iVal < inner[id]) {
         const ov = inner[id], og = firstGroup[id];
         inner[id] = iVal; firstGroup[id] = g; second[id] = ov; secondGroup[id] = og;
        }
       }
      }
     }
    }
   } else {
    const w = (z - pr.sz) * pr.sign;
    const w2 = w * w;
    const sx = pr.sx, sy = pr.sy, ux = pr.ux, uy = pr.uy, sign = pr.sign;
    const doFdm = fdmOn && w > 0;
    const doSupport = doFdm && sign > 0;

    for (let j = j0; j <= j1; j++) {
     const dy = oy + j * h - sy;
     let id = j * nx + i0;
     let dx = ox + i0 * h - sx;
     for (let i = i0; i <= i1; i++, id++, dx += h) {
      const u = dx * ux + dy * uy;
      const v = -dx * uy + dy * ux;
      let dist, oVal, iVal;
      if (w >= 0) {
       const rho = Math.sqrt(u * u + w2);
       const dr = rho - R;
       dist = Math.sqrt(dr * dr + v * v);
       if (doFdm) {
        const shaped = roofDistanceAtSlope(v, dr * sign, ri, roofSlope * Math.min(1, w / rho));
        oVal = dist - ro;
        const shW = shaped - wall;
        if (shW < oVal) oVal = shW;
        if (doSupport) {
         const sup = upperArchSupport(u, v, w, R, ro);
         if (sup < oVal) oVal = sup;
        }
        if (oVal < outer[id]) outer[id] = oVal;
        if (shapedPartition) {
         iVal = dist - ri;
        } else {
         if (shaped < inner[id]) inner[id] = shaped;
         continue;
        }
       } else {
        oVal = dist - ro;
        if (oVal < outer[id]) outer[id] = oVal;
        iVal = dist - ri;
       }
      } else {
       const au = (u < 0 ? -u : u) - R;
       dist = Math.sqrt(au * au + v * v + w2);
       oVal = dist - ro;
       iVal = dist - ri;
       if (pr.s.moving) {
        oVal = Math.max(oVal, -w);
        iVal = Math.max(iVal, -w);
       }
       if (oVal < outer[id]) outer[id] = oVal;
      }

      if (!separate) {
       if (iVal < inner[id]) inner[id] = iVal;
      } else if (g >= 0) {
       if (firstGroup[id] === g) {
        if (iVal < inner[id]) inner[id] = iVal;
       } else if (secondGroup[id] === g) {
        if (iVal < second[id]) {
         second[id] = iVal;
         if (iVal < inner[id]) {
          const ov = inner[id], og = firstGroup[id];
          inner[id] = iVal; firstGroup[id] = g; second[id] = ov; secondGroup[id] = og;
         }
        }
       } else if (iVal < second[id]) {
        second[id] = iVal; secondGroup[id] = g;
        if (iVal < inner[id]) {
         const ov = inner[id], og = firstGroup[id];
         inner[id] = iVal; firstGroup[id] = g; second[id] = ov; secondGroup[id] = og;
        }
       }
      }
     }
    }
   }
  }

  // Pass 2 (dense FDM only): intersect shaped bore with round-group partition.
  if (shapedPartition) {
   shapedInner.fill(4 * h);
   for (let pi = 0; pi < primitives.length; pi++) {
    const pr = primitives[pi];
    if (z < pr.z0 || z > pr.z1) continue;
    const g = pr.group(z);
    if (g < 0) continue;
    const i0 = pr.ix[0], i1 = pr.ix[1], j0 = pr.iy[0], j1 = pr.iy[1];

    if (pr.kind === 0) {
     const axial = z < pr.low ? pr.low - z : z > pr.high ? z - pr.high : 0;
     const axial2 = axial * axial;
     let r0 = ro;
     if (pr.first) {
      let t = (pr.voiceInlet - z - p.seatLength) / transDenom;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      r0 = seatR + (ro - seatR) * t;
     }
     const sx = pr.sx, sy = pr.sy;
     const cap = pr.s.stopped ? pr.s.z1 - z : -Infinity;
     for (let j = j0; j <= j1; j++) {
      const dy = oy + j * h - sy, dy2 = dy * dy + axial2;
      let id = j * nx + i0, dx = ox + i0 * h - sx;
      for (let i = i0; i <= i1; i++, id++, dx += h) {
       if (firstGroup[id] !== g) continue;
       const vSh = Math.max(Math.sqrt(dx * dx + dy2) - r0 + wall, cap);
       if (vSh < shapedInner[id]) shapedInner[id] = vSh;
      }
     }
    } else {
     const w = (z - pr.sz) * pr.sign, w2 = w * w;
     const sx = pr.sx, sy = pr.sy, ux = pr.ux, uy = pr.uy, sign = pr.sign;
     for (let j = j0; j <= j1; j++) {
      const dy = oy + j * h - sy;
      let id = j * nx + i0, dx = ox + i0 * h - sx;
      for (let i = i0; i <= i1; i++, id++, dx += h) {
       if (firstGroup[id] !== g) continue;
       const u = dx * ux + dy * uy, v = -dx * uy + dy * ux;
       let vSh;
       if (w > 0) {
        const rho = Math.sqrt(u * u + w2);
        vSh = roofDistanceAtSlope(v, (rho - R) * sign, ri, roofSlope * Math.min(1, w / rho));
       } else {
        const au = (u < 0 ? -u : u) - R;
        vSh = Math.sqrt(au * au + v * v + w2) - ri;
       }
       if (vSh < shapedInner[id]) shapedInner[id] = vSh;
      }
     }
    }
   }
   for (let id = 0; id < stride; id++) {
    inner[id] = secondGroup[id] >= 0
     ? Math.max(shapedInner[id], (wall - (second[id] - inner[id])) * 0.5)
     : shapedInner[id];
   }
  } else if (separate) {
   for (let id = 0; id < stride; id++) {
    if (secondGroup[id] >= 0) inner[id] = partitionDistance(inner[id], second[id], wall);
   }
  }

  if (plinth && z <= bottom + 0.5 + 4 * h) {
   const zClip = Math.max(-z, z - bottom - 0.5);
   for (let id = 0; id < stride; id++) {
    const pv = plinth[id] > zClip ? plinth[id] : zClip;
    if (pv < outer[id]) outer[id] = pv;
   }
  }

  for (let bi = 0; bi < bundles.length; bi++) {
   const q = bundles[bi];
   if (z < q.z0 - 4 * h || z > q.z1 + 4 * h) continue;
   const zClip = Math.max(q.z0 - z, z - q.z1);
   const planar = q.planar;
   for (let id = 0; id < stride; id++) {
    const bv = planar[id] > zClip ? planar[id] : zClip;
    if (bv < outer[id]) outer[id] = bv;
   }
  }

  for (let ji = 0; ji < joins.length; ji++) {
   const q = joins[ji];
   const axial = z < q.z0 ? q.z0 - z : z > q.z1 ? z - q.z1 : 0;
   const limit = q.radius + 4 * h;
   if (axial >= limit) continue;
   const axial2 = axial * axial, planar = q.planar, qRad = q.radius;
   for (let j = q.minJ; j <= q.maxJ; j++) {
    let id = j * nx + q.minI;
    for (let i = q.minI; i <= q.maxI; i++, id++) {
     const pv = planar[id];
     if (pv < limit) {
      const jv = Math.sqrt(pv * pv + axial2) - qRad;
      if (jv < outer[id]) outer[id] = jv;
     }
    }
   }
  }

  if (closePockets) fillOuterPockets(outer, pocketMask);

  const zTop = z - inlet, zBot = -z;
  const zCap = zTop > zBot ? zTop : zBot;
  for (let id = 0; id < stride; id++) {
   const negIn = -inner[id];
   let v = outer[id];
   if (negIn > v) v = negIn;
   if (zCap > v) v = zCap;
   outer[id] = v;
  }

  if (outletRelief) {
   const [ix0, ix1] = reliefX, [iy0, iy1] = reliefY;
   for (let j = iy0; j <= iy1; j++) {
    const dy = oy + j * h - outletRelief.y;
    let id = j * nx + ix0;
    for (let i = ix0; i <= ix1; i++, id++) {
     const dx = ox + i * h - outletRelief.x;
     outer[id] = Math.max(outer[id], outletRelief.radius - Math.hypot(dx, dy));
    }
   }
  }

  if (holeData.length) {
   for (let hi = 0; hi < holeData.length; hi++) {
    const hd = holeData[hi];
    if (Math.abs(z - hd.qz) > hd.r) continue;
    const i0 = hd.ix[0], i1 = hd.ix[1], j0 = hd.iy[0], j1 = hd.iy[1];
    for (let j = j0; j <= j1; j++) {
     const y = oy + j * h;
     let id = j * nx + i0;
     for (let i = i0; i <= i1; i++, id++) {
      outer[id] = subtractDrill(outer[id], holeFieldFast(hd, ox + i * h, y, z));
     }
    }
   }
  }

  const epsClamp = h * 0.00015;
  for (let id = 0; id < stride; id++) {
   const v = outer[id];
   if (v > -epsClamp && v < epsClamp) outer[id] = v < 0 ? -epsClamp : epsClamp;
  }
 }

 const chunks = [], normalChunks = [];
 let chunk = new Float32Array(9 * 16384);
 let normalChunk = smooth ? new Float32Array(chunk.length) : null;
 let used = 0, total = 0, volume = 0;

 function emitTri(pa, ia, pb, ib, pc, ic) {
  const ax = pa[ia], ay = pa[ia + 1], az = pa[ia + 2];
  const bx = pb[ib], by = pb[ib + 1], bz = pb[ib + 2];
  const cx = pc[ic], cy = pc[ic + 1], cz = pc[ic + 2];

  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  const xx = uy * vz - uz * vy, xy = uz * vx - ux * vz, xz = ux * vy - uy * vx;
  volume += (ax * xx + ay * xy + az * xz) / 6;

  if (used === chunk.length) {
   chunks.push(chunk);
   chunk = new Float32Array(chunk.length);
   if (smooth) {
    normalChunks.push(normalChunk);
    normalChunk = new Float32Array(chunk.length);
   }
   used = 0;
  }

  chunk[used] = ax; chunk[used + 1] = ay; chunk[used + 2] = az;
  chunk[used + 3] = bx; chunk[used + 4] = by; chunk[used + 5] = bz;
  chunk[used + 6] = cx; chunk[used + 7] = cy; chunk[used + 8] = cz;

  if (smooth) {
   const fl = Math.sqrt(xx * xx + xy * xy + xz * xz) || 1;
   const fx = xx / fl, fy = xy / fl, fz = xz / fl;
   let nx0 = pa[ia + 3], ny0 = pa[ia + 4], nz0 = pa[ia + 5];
   if (fx * nx0 + fy * ny0 + fz * nz0 <= 0.25) { nx0 = fx; ny0 = fy; nz0 = fz; }
   let nx1 = pb[ib + 3], ny1 = pb[ib + 4], nz1 = pb[ib + 5];
   if (fx * nx1 + fy * ny1 + fz * nz1 <= 0.25) { nx1 = fx; ny1 = fy; nz1 = fz; }
   let nx2 = pc[ic + 3], ny2 = pc[ic + 4], nz2 = pc[ic + 5];
   if (fx * nx2 + fy * ny2 + fz * nz2 <= 0.25) { nx2 = fx; ny2 = fy; nz2 = fz; }
   normalChunk[used] = nx0; normalChunk[used + 1] = ny0; normalChunk[used + 2] = nz0;
   normalChunk[used + 3] = nx1; normalChunk[used + 4] = ny1; normalChunk[used + 5] = nz1;
   normalChunk[used + 6] = nx2; normalChunk[used + 7] = ny2; normalChunk[used + 8] = nz2;
  }

  used += 9;
  total += 9;
  if (total > 108_000_000) throw Error(t("Too many triangles. Choose a coarser mesh step."));
 }

 // Scratch buffers for polygon triangulation (zero allocations per cell).
 const polyPools = new Array(13);
 const polyOffsets = new Int32Array(13);
 const remPools = new Array(13);
 const remOffsets = new Int32Array(13);

 function triangulatePoly(len) {
  if (len === 3) {
   emitTri(polyPools[0], polyOffsets[0], polyPools[1], polyOffsets[1], polyPools[2], polyOffsets[2]);
   return;
  }

  if (len === 4) {
   const p0 = polyPools[0], o0 = polyOffsets[0], p1 = polyPools[1], o1 = polyOffsets[1];
   const p2 = polyPools[2], o2 = polyOffsets[2], p3 = polyPools[3], o3 = polyOffsets[3];
   const x0 = p0[o0], y0 = p0[o0 + 1], z0 = p0[o0 + 2];
   const x1 = p1[o1], y1 = p1[o1 + 1], z1 = p1[o1 + 2];
   const x2 = p2[o2], y2 = p2[o2 + 1], z2 = p2[o2 + 2];
   const x3 = p3[o3], y3 = p3[o3 + 1], z3 = p3[o3 + 2];
   const q02 = Math.min(triQuality(x0, y0, z0, x1, y1, z1, x2, y2, z2), triQuality(x0, y0, z0, x2, y2, z2, x3, y3, z3));
   const q13 = Math.min(triQuality(x0, y0, z0, x1, y1, z1, x3, y3, z3), triQuality(x1, y1, z1, x2, y2, z2, x3, y3, z3));
   if (q02 >= q13) {
    emitTri(p0, o0, p1, o1, p2, o2);
    emitTri(p0, o0, p2, o2, p3, o3);
   } else {
    emitTri(p0, o0, p1, o1, p3, o3);
    emitTri(p1, o1, p2, o2, p3, o3);
   }
   return;
  }

  // Ear clipping on dominant axis for 5..12-vertex polygons.
  let nnx = 0, nny = 0, nnz = 0;
  for (let i = 0; i < len; i++) {
   const pa = polyPools[i], oa = polyOffsets[i];
   const ni = (i + 1) % len, pb = polyPools[ni], ob = polyOffsets[ni];
   nnx += (pa[oa + 1] - pb[ob + 1]) * (pa[oa + 2] + pb[ob + 2]);
   nny += (pa[oa + 2] - pb[ob + 2]) * (pa[oa] + pb[ob]);
   nnz += (pa[oa] - pb[ob]) * (pa[oa + 1] + pb[ob + 1]);
  }
  const ax = Math.abs(nnx), ay = Math.abs(nny), az = Math.abs(nnz);
  const axis = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
  const sign = Math.sign(axis === 0 ? nnx : axis === 1 ? nny : nnz) || 1;

  let rem = len;
  for (let i = 0; i < len; i++) {
   remPools[i] = polyPools[i];
   remOffsets[i] = polyOffsets[i];
  }

  const turnSign = (pa, oa, pb, ob, pc, oc) => {
   const ux = pb[ob] - pa[oa], uy = pb[ob + 1] - pa[oa + 1], uz = pb[ob + 2] - pa[oa + 2];
   const vx = pc[oc] - pa[oa], vy = pc[oc + 1] - pa[oa + 1], vz = pc[oc + 2] - pa[oa + 2];
   const c = axis === 0 ? uy * vz - uz * vy : axis === 1 ? uz * vx - ux * vz : ux * vy - uy * vx;
   return c * sign;
  };

  while (rem > 3) {
   let best = -1, bestQ = -1;
   for (let i = 0; i < rem; i++) {
    const ia = (i + rem - 1) % rem, ic = (i + 1) % rem;
    const pa = remPools[ia], oa = remOffsets[ia];
    const pb = remPools[i], ob = remOffsets[i];
    const pc = remPools[ic], oc = remOffsets[ic];
    if (turnSign(pa, oa, pb, ob, pc, oc) <= 0) continue;

    let contains = false;
    for (let k = 0; k < rem; k++) {
     if (k === ia || k === i || k === ic) continue;
     const pk = remPools[k], ok = remOffsets[k];
     if (turnSign(pa, oa, pb, ob, pk, ok) > 0 && turnSign(pb, ob, pc, oc, pk, ok) > 0 && turnSign(pc, oc, pa, oa, pk, ok) > 0) {
      contains = true;
      break;
     }
    }
    if (contains) continue;
    const q = triQuality(pa[oa], pa[oa + 1], pa[oa + 2], pb[ob], pb[ob + 1], pb[ob + 2], pc[oc], pc[oc + 1], pc[oc + 2]);
    if (q > bestQ) {
     bestQ = q;
     best = i;
    }
   }

   if (best < 0) {
    for (let j = 1; j + 1 < rem; j++) {
     emitTri(remPools[0], remOffsets[0], remPools[j], remOffsets[j], remPools[j + 1], remOffsets[j + 1]);
    }
    return;
   }

   const ia = (best + rem - 1) % rem, ic = (best + 1) % rem;
   emitTri(remPools[ia], remOffsets[ia], remPools[best], remOffsets[best], remPools[ic], remOffsets[ic]);
   for (let k = best; k + 1 < rem; k++) {
    remPools[k] = remPools[k + 1];
    remOffsets[k] = remOffsets[k + 1];
   }
   rem--;
  }
  emitTri(remPools[0], remOffsets[0], remPools[1], remOffsets[1], remPools[2], remOffsets[2]);
 }

 // Slab edge vertex caches: every shared grid edge is solved ONCE across all 4 cells.
 // Store (vertexIndex + 1) with per-plane generation stamp so zero clearing is needed.
 let exLowIdx = new Int32Array(stride), eyLowIdx = new Int32Array(stride);
 let exLowStamp = new Int32Array(stride), eyLowStamp = new Int32Array(stride);
 let exHighIdx = new Int32Array(stride), eyHighIdx = new Int32Array(stride);
 let exHighStamp = new Int32Array(stride), eyHighStamp = new Int32Array(stride);
 const ezIdx = new Int32Array(stride), ezStamp = new Int32Array(stride);

 let lowPool = createPool(4096), highPool = createPool(4096);
 const zPool = createPool(4096);
 let lowGen = 1, highGen = 2, zGen = 3;

 const values = new Float64Array(8);
 const links = new Int8Array(12);
 const cellPools = new Array(12);
 const cellOffsets = new Int32Array(12);

 let lower = aPlane, upper = bPlane;
 let lowerPocket = pocketA, upperPocket = pocketB;
 fill(zAt(0), lower, lowerPocket);

 // Solve exact root on edge P(t) = A + t*(B - A) using bracketed Illinois method.
 function solveEdgeRoot(ax, ay, az, bx, by, bz, va, vb, primCount, pocketDirty, hasHoleNear) {
  let t = va / (va - vb);
  if (!refine && !hasHoleNear) return t;

  let flo = va, fhi = vb;
  if (pocketDirty) {
   flo = evalPoint(ax, ay, az, localPrims, primCount, true);
   fhi = evalPoint(bx, by, bz, localPrims, primCount, true);
   if ((flo < 0) !== (va < 0) || (fhi < 0) !== (vb < 0)) return t;
  }

  let lo = 0, hi = 1, side = 0;
  const nearSocket = d.bodySegments && Math.min(az,bz) < 2 * h;
  const nearTenon = outletRelief && (Math.max(az,bz) > inlet - 2 * h
   || (Math.max(az,bz) > bottom + 0.5 - 2 * h && Math.min(az,bz) < bottom + 0.5 + 2 * h));
  const precise = field || hasHoleNear || nearSocket || nearTenon;
  const maxIter = precise ? 12 : 3;
  const tol = precise ? 1e-5 : 8e-4;
  const dx = bx - ax, dy = by - ay, dz = bz - az;

  for (let it = 0; it < maxIter; it++) {
   let m = fhi !== flo ? (lo * fhi - hi * flo) / (fhi - flo) : (lo + hi) * 0.5;
   if (!(m > lo && m < hi) || it % 3 === 2) m = (lo + hi) * 0.5;
   const fm = evalPoint(ax + m * dx, ay + m * dy, az + m * dz, localPrims, primCount, hasHoleNear);
   if (Math.abs(fm) < tol || (hi - lo) < 2e-4) {
    t = m;
    break;
   }
   if ((fm < 0) === (flo < 0)) {
    lo = m; flo = fm;
    if (side === 1) fhi *= 0.5;
    side = 1;
   } else {
    hi = m; fhi = fm;
    if (side === -1) flo *= 0.5;
    side = -1;
   }
   t = (lo + hi) * 0.5;
  }
  return t < 0.00015 ? 0.00015 : t > 0.99985 ? 0.99985 : t;
 }

 // Tetrahedral finite-difference normal of the exact analytical SDF at (px, py, pz).
 const normEps = Math.min(0.035, h * 0.12);
 function writeNormal(pd, off, px, py, pz, primCount, hasHoleNear, planeA, planeB, idxA, idxB, xA, yA, xB, yB, t, dz) {
  const e = normEps;
  const f0 = evalPoint(px + e, py - e, pz - e, localPrims, primCount, hasHoleNear);
  const f1 = evalPoint(px - e, py - e, pz + e, localPrims, primCount, hasHoleNear);
  const f2 = evalPoint(px - e, py + e, pz - e, localPrims, primCount, hasHoleNear);
  const f3 = evalPoint(px + e, py + e, pz + e, localPrims, primCount, hasHoleNear);
  let gx = f0 - f1 - f2 + f3;
  let gy = -f0 - f1 + f2 + f3;
  let gz = -f0 + f1 - f2 + f3;
  const gl = Math.sqrt(gx * gx + gy * gy + gz * gz);
  if (gl > 1e-9) {
   const inv = 1 / gl;
   pd[off + 3] = gx * inv;
   pd[off + 4] = gy * inv;
   pd[off + 5] = gz * inv;
   return;
  }

  // Fallback to grid gradient if analytical gradient vanishes.
  const gaX = (planeA[idxA + (xA < nx - 1 ? 1 : 0)] - planeA[idxA - (xA > 0 ? 1 : 0)]) / (h * (xA > 0 && xA < nx - 1 ? 2 : 1));
  const gaY = (planeA[idxA + (yA < ny - 1 ? nx : 0)] - planeA[idxA - (yA > 0 ? nx : 0)]) / (h * (yA > 0 && yA < ny - 1 ? 2 : 1));
  const gaZ = (upper[idxA] - lower[idxA]) / dz;
  const gbX = (planeB[idxB + (xB < nx - 1 ? 1 : 0)] - planeB[idxB - (xB > 0 ? 1 : 0)]) / (h * (xB > 0 && xB < nx - 1 ? 2 : 1));
  const gbY = (planeB[idxB + (yB < ny - 1 ? nx : 0)] - planeB[idxB - (yB > 0 ? nx : 0)]) / (h * (yB > 0 && yB < ny - 1 ? 2 : 1));
  const gbZ = (upper[idxB] - lower[idxB]) / dz;
  gx = gaX + (gbX - gaX) * t;
  gy = gaY + (gbY - gaY) * t;
  gz = gaZ + (gbZ - gaZ) * t;
  const inv = 1 / (Math.sqrt(gx * gx + gy * gy + gz * gz) || 1);
  pd[off + 3] = gx * inv;
  pd[off + 4] = gy * inv;
  pd[off + 5] = gz * inv;
 }

 for (let k = 0; k < nz - 1; k++) {
  const z0 = zAt(k), z1 = zAt(k + 1), dz = z1 - z0;
  fill(z1, upper, upperPocket);

  const zLo = z0 - normEps, zHi = z1 + normEps;
  slabPrims = primitives.filter(pr => pr.z1 >= zLo && pr.z0 <= zHi);
  slabBundles = bundles.length ? bundles.filter(q => q.z1 + 4 * h >= zLo && q.z0 - 4 * h <= zHi) : bundles;
  slabJoins = joins.length ? joins.filter(q => q.z1 + q.radius + 4 * h >= zLo && q.z0 - q.radius - 4 * h <= zHi) : joins;
  slabPlinth = Boolean(plinthHull) && zLo <= bottom + 0.5 + 4 * h;

  const activeHoles = holeData.length
   ? holeData.filter(hd => hd.qz + hd.hr + lip + 3 * h >= zLo && hd.qz - hd.hr - lip - 3 * h <= zHi)
   : [];
  slabHoles = activeHoles;
  const hasActiveHoles = activeHoles.length > 0;

  // Helper to resolve or reuse an edge vertex in the appropriate slab pool.
  function resolveEdge(e, i, j, id) {
   let cacheIdx, cacheStamp, gen, pool, slot;
   if (e === 0) { cacheIdx = exLowIdx; cacheStamp = exLowStamp; gen = lowGen; pool = lowPool; slot = id; }
   else if (e === 1) { cacheIdx = eyLowIdx; cacheStamp = eyLowStamp; gen = lowGen; pool = lowPool; slot = id + 1; }
   else if (e === 2) { cacheIdx = exLowIdx; cacheStamp = exLowStamp; gen = lowGen; pool = lowPool; slot = id + nx; }
   else if (e === 3) { cacheIdx = eyLowIdx; cacheStamp = eyLowStamp; gen = lowGen; pool = lowPool; slot = id; }
   else if (e === 4) { cacheIdx = exHighIdx; cacheStamp = exHighStamp; gen = highGen; pool = highPool; slot = id; }
   else if (e === 5) { cacheIdx = eyHighIdx; cacheStamp = eyHighStamp; gen = highGen; pool = highPool; slot = id + 1; }
   else if (e === 6) { cacheIdx = exHighIdx; cacheStamp = exHighStamp; gen = highGen; pool = highPool; slot = id + nx; }
   else if (e === 7) { cacheIdx = eyHighIdx; cacheStamp = eyHighStamp; gen = highGen; pool = highPool; slot = id; }
   else if (e === 8) { cacheIdx = ezIdx; cacheStamp = ezStamp; gen = zGen; pool = zPool; slot = id; }
   else if (e === 9) { cacheIdx = ezIdx; cacheStamp = ezStamp; gen = zGen; pool = zPool; slot = id + 1; }
   else if (e === 10) { cacheIdx = ezIdx; cacheStamp = ezStamp; gen = zGen; pool = zPool; slot = id + nx; }
   else { cacheIdx = ezIdx; cacheStamp = ezStamp; gen = zGen; pool = zPool; slot = id + nx + 1; }

   if (cacheStamp[slot] === gen) {
    cellPools[e] = pool.data;
    cellOffsets[e] = cacheIdx[slot];
    return;
   }

   const a = edgeA[e], b = edgeB[e];
   const A = bits[a], B = bits[b];
   const ax = ox + (i + A[0]) * h, ay = oy + (j + A[1]) * h, az = A[2] ? z1 : z0;
   const bx = ox + (i + B[0]) * h, by = oy + (j + B[1]) * h, bz = B[2] ? z1 : z0;

   let nearHole = false;
   if (hasActiveHoles) {
    const mx = (ax + bx) * 0.5, my = (ay + by) * 0.5, mz = (az + bz) * 0.5;
    const zSlack = A[2] === B[2] ? 0 : dz * 0.5;
    const dSlack = (A[2] === B[2] ? h : dz) * 0.5;
    for (let hi = 0; hi < activeHoles.length; hi++) {
     const hd = activeHoles[hi];
     if (Math.abs(mz - hd.qz) <= hd.hr + lip + 2 * h + zSlack
      && Math.abs(holeFieldFast(hd, mx, my, mz)) <= lip + 2 * h + dSlack) {
      nearHole = true;
      break;
     }
    }
   }

   const idxA = id + A[0] + A[1] * nx;
   const idxB = id + B[0] + B[1] * nx;
   const needEval = refine || nearHole || smooth;
   const primCount = needEval
    ? filterLocalPrims(Math.min(ax, bx) - normEps, Math.max(ax, bx) + normEps, Math.min(ay, by) - normEps, Math.max(ay, by) + normEps)
    : 0;
   const pocketDirty = closePockets && (((a < 4 ? lowerPocket : upperPocket)[idxA] | (b < 4 ? lowerPocket : upperPocket)[idxB]) !== 0);

   const t = solveEdgeRoot(ax, ay, az, bx, by, bz, values[a], values[b], primCount, pocketDirty, nearHole);
   const px = Math.fround(ax + (bx - ax) * t);
   const py = Math.fround(ay + (by - ay) * t);
   const pz = Math.fround(az + (bz - az) * t);

   const vIdx = pool.count++;
   ensurePool(pool, pool.count);
   const off = vIdx * 6;
   const pd = pool.data;
   pd[off] = px;
   pd[off + 1] = py;
   pd[off + 2] = pz;

   if (smooth) {
    writeNormal(pd, off, px, py, pz, primCount, nearHole, a < 4 ? lower : upper, b < 4 ? lower : upper, idxA, idxB, i + A[0], j + A[1], i + B[0], j + B[1], t, dz);
   }

   cacheStamp[slot] = gen;
   cacheIdx[slot] = off;
   cellPools[e] = pd;
   cellOffsets[e] = off;
  }

  for (let j = 0; j < ny - 1; j++) {
   const row = j * nx;
   for (let i = 0; i < nx - 1; i++) {
    const id = row + i;
    const v0 = lower[id], v1 = lower[id + 1], v2 = lower[id + nx], v3 = lower[id + nx + 1];
    const v4 = upper[id], v5 = upper[id + 1], v6 = upper[id + nx], v7 = upper[id + nx + 1];
    const mask = (v0 < 0 ? 1 : 0) | (v1 < 0 ? 2 : 0) | (v2 < 0 ? 4 : 0) | (v3 < 0 ? 8 : 0)
     | (v4 < 0 ? 16 : 0) | (v5 < 0 ? 32 : 0) | (v6 < 0 ? 64 : 0) | (v7 < 0 ? 128 : 0);
    if (mask === 0 || mask === 255) continue;

    values[0] = v0; values[1] = v1; values[2] = v2; values[3] = v3;
    values[4] = v4; values[5] = v5; values[6] = v6; values[7] = v7;

    if (!isSaddleMask[mask]) {
     const loops = staticLoops[mask];
     for (let li = 0; li < loops.length; li++) {
      const loop = loops[li], len = loop.length;
      for (let m = 0; m < len; m++) {
       const e = loop[m];
       resolveEdge(e, i, j, id);
       polyPools[m] = cellPools[e];
       polyOffsets[m] = cellOffsets[e];
      }
      triangulatePoly(len);
     }
    } else {
     linksFor(values, mask, links);
     for (let e = 0; e < 12; e++) {
      if (links[e] < 0) continue;
      let len = 0, q = e;
      do {
       resolveEdge(q, i, j, id);
       polyPools[len] = cellPools[q];
       polyOffsets[len] = cellOffsets[q];
       len++;
       const next = links[q];
       links[q] = -1;
       q = next;
      } while (q !== e && q >= 0 && len < 13);
      if (q !== e || len < 3) throw Error(t("Open mesh cell contour."));
      triangulatePoly(len);
     }
    }
   }
  }

  // Advance slab: upper plane edges become lower plane edges for k + 1.
  [lower, upper] = [upper, lower];
  [lowerPocket, upperPocket] = [upperPocket, lowerPocket];
  [exLowIdx, exHighIdx] = [exHighIdx, exLowIdx];
  [eyLowIdx, eyHighIdx] = [eyHighIdx, eyLowIdx];
  [exLowStamp, exHighStamp] = [exHighStamp, exLowStamp];
  [eyLowStamp, eyHighStamp] = [eyHighStamp, eyLowStamp];
  [lowPool, highPool] = [highPool, lowPool];
  lowGen = highGen;
  highGen = zGen + 1;
  zGen = highGen + 1;
  highPool.count = 0;
  zPool.count = 0;
 }

 if (!total || volume <= 0) throw Error(t("Could not build a closed mesh."));

 function join(parts, last) {
  const out = new Float32Array(total);
  let off = 0;
  for (const c of parts) {
   out.set(c, off);
   off += c.length;
  }
  out.set(last.subarray(0, used), off);
  return out;
 }

 const positions = join(chunks, chunk);
 let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
 for (let i = 0; i < positions.length; i += 3) {
  const x = positions[i], y = positions[i + 1], z = positions[i + 2];
  if (x < minX) minX = x; if (x > maxX) maxX = x;
  if (y < minY) minY = y; if (y > maxY) maxY = y;
  if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
 }

 return {
  positions,
  bounds: [minX, maxX, minY, maxY, minZ, maxZ],
  ...(smooth ? {normals: join(normalChunks, normalChunk)} : {}),
  volume,
  step: h,
  triangles: total / 9,
  gridLayers: nz,
  fullGridLayers: fullNZ
 };
}

// General implicit part, in millimetres, with its lowest point at z = 0.
export function meshImplicit(field, bounds, height, step, {smooth = false} = {}) {
 const p = {wall: 2, outer: 4, a: 1, seatResolved: 4, transitionResolved: 0};
 return mesh({p, bounds, inlet: height, bottom: 0, cols: [], segments: []}, step, {field, smooth, compress: false});
}

export function stl(positions) {
 if (!positions.length || positions.length % 9) throw Error(t("Invalid STL mesh."));
 const n = positions.length / 9;
 const b = new ArrayBuffer(84 + n * 50), v = new DataView(b);
 new Uint8Array(b).set(new TextEncoder().encode('Bass Tube Studio | units mm'));
 v.setUint32(80, n, true);
 for (let j = 0, o = 84; j < positions.length; j += 9, o += 50) {
  const ax = positions[j], ay = positions[j + 1], az = positions[j + 2];
  const ux = positions[j + 3] - ax, uy = positions[j + 4] - ay, uz = positions[j + 5] - az;
  const wx = positions[j + 6] - ax, wy = positions[j + 7] - ay, wz = positions[j + 8] - az;
  const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx;
  const l = Math.sqrt(x * x + y * y + z * z) || 1;
  v.setFloat32(o, x / l, true);
  v.setFloat32(o + 4, y / l, true);
  v.setFloat32(o + 8, z / l, true);
  for (let k = 0; k < 9; k++) v.setFloat32(o + 12 + 4 * k, positions[j + k], true);
 }
 return b;
}
