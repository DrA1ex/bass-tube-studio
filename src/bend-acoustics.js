import {roofAngle, roofProfile} from './fdm.js';

const PI = Math.PI;
const cache = new Map();

function gaussLegendre(order) {
 const nodes = [];
 for (let i = 0; i < order; i++) {
  let x = Math.cos(PI * (i + .75) / (order + .5));
  let slope;
  for (let j = 0; j < 8; j++) {
   let p = 1, prev = 0;
   for (let k = 1; k <= order; k++) {
    [p, prev] = [((2*k-1)*x*p - (k-1)*prev)/k, p];
   }
   slope = order*(x*p - prev)/(x*x-1);
   const shift = p/slope;
   x -= shift;
   if (Math.abs(shift) < 1e-14) break;
  }
  nodes.push([(1+x)/2, 1/((1-x*x)*slope*slope)]);
 }
 return nodes;
}

function integrate(nodes, start, end, accumulate) {
 const span = end - start;
 if (span <= 0) return;
 for (const [x, w] of nodes) accumulate(start + span*x, span*w);
}

const standardGrid = gaussLegendre(16);
const transversePowers = [[0,0],[0,1],[0,2],[2,0],[0,3],[2,1],[0,4],[2,2],[4,0]];

function minimizeEnergy(energy, gram, linear) {
 // Cholesky factorization. The energy reduction is ||L^-1 b||².
 for (let j = 0; j < linear.length; j++) {
  const row = gram[j];
  for (let i = 0; i <= j; i++) {
   for (let k = 0; k < i; k++) row[i] -= row[k]*gram[i][k];
   row[i] = i === j ? Math.sqrt(row[i]) : row[i]/gram[i][i];
  }
  for (let i = 0; i < j; i++) linear[j] -= row[i]*linear[i];
  linear[j] /= row[j];
  energy -= linear[j]*linear[j];
 }
 return energy;
}

// Unit potential drop between round caps, with zero normal flow on the roof.
// Minimize the dimensionless Dirichlet energy over the actual FDM profile
// using sin(2kθ) times transverse polynomials. Reflection in x and in the
// middle of the bend reduces the domain to x ≥ 0, θ ≤ π/2. In bend
// coordinates the metric coefficient is r = 1 + sign*y. The lower roof may
// run into the bend axis: integrate only r ≥ 0, as in the mesh, and make all
// angular variation vanish there. This is a low-frequency isolated-return
// approximation. It omits neighbouring-bore partitions and junction flow in
// the adjoining legs.
function solveShapedBend(q, degrees, sign, nodes, harmonics, powers) {
 const capClearance = 1 - q;
 const modes = harmonics*powers.length;
 const gram = Array.from({length:modes}, () => new Float64Array(modes));
 const linear = new Float64Array(modes);
 const angular = new Float64Array(modes);
 const across = new Float64Array(modes);
 const radial = new Float64Array(modes);
 let energy = 0, volume = 0, area = 0;

 integrate(nodes, 0, PI/2, (theta, wt) => {
  const angle = roofAngle(degrees, Math.sin(theta));
  const {r: circleR} = roofProfile(q, angle);
  const sine = Math.sin(angle), cosine = Math.cos(angle);
  const cutY = -sign, regularY = -sign*q;
  const cuts = [0, angle, PI/2];
  // Split transverse quadrature at the kink of the axis regularization and
  // where either that kink or the axis meets the roof. x = circleR*sin(t)
  // removes the square-root singularity at the edge of the circular arc.
  for (const y of [regularY, cutY]) {
   if (y >= circleR*cosine && y < circleR/cosine) {
    cuts.push(Math.asin((1-y*cosine/circleR)/sine));
   } else if (Math.abs(y) < circleR) {
    cuts.push(Math.acos(Math.abs(y)/circleR));
   }
  }
  cuts.sort((a, b) => a - b);
  const angularSines = Array.from({length:harmonics}, (_, k) => Math.sin(2*(k+1)*theta));
  const angularDerivatives = angularSines.map((_, k) => 2*(k+1)*Math.cos(2*(k+1)*theta));

  for (let i = 1; i < cuts.length; i++) integrate(nodes, cuts[i-1], cuts[i], (t, wx) => {
   const x = circleR*Math.sin(t);
   const lower = -circleR*Math.cos(t);
   const upper = t < angle ? (circleR - x*sine)/cosine : -lower;
   const lo = sign > 0 ? Math.max(lower, cutY) : lower;
   const hi = sign < 0 ? Math.min(upper, cutY) : upper;
   const mid = Math.max(lo, Math.min(hi, regularY));
   const widthWeight = 4*wt*wx*(-lower);
   const sample = (y, wy) => {
    const radius = 1 + sign*y;
    const weight = widthWeight*wy;
    const reduced = radius < capClearance;
    const factor = reduced ? radius/capClearance : 1;
    const df = reduced ? sign/capClearance : 0;
    const baseTheta = factor/PI;
    const baseRadial = df*(theta/PI - .5);
    const weightedAngular = weight/radius;
    const weightedTransverse = weight*radius;
    energy += weightedAngular*baseTheta**2 + weightedTransverse*baseRadial**2;
    volume += weightedTransverse;
    area += weight;
    let j = 0;
    for (let k = 0; k < harmonics; k++) {
     for (const [nx, ny] of powers) {
      const px = (x/q)**nx, py = (y/q)**ny;
      const dx = nx ? nx*(x/q)**(nx-1)/q : 0;
      const dy = ny ? ny*(y/q)**(ny-1)/q : 0;
      angular[j] = angularDerivatives[k]*factor*px*py;
      across[j] = angularSines[k]*factor*dx*py;
      radial[j] = angularSines[k]*px*(factor*dy + df*py);
      linear[j] += weightedAngular*baseTheta*angular[j] + weightedTransverse*baseRadial*radial[j];
      for (let i = 0; i <= j; i++) {
       gram[j][i] += weightedAngular*angular[j]*angular[i]
        + weightedTransverse*(across[j]*across[i] + radial[j]*radial[i]);
      }
      j++;
     }
    }
   };
   integrate(nodes, lo, mid, sample);
   integrate(nodes, mid, hi, sample);
  });
 });

 const sectionArea = PI*q*q;
 const solvedEnergy = minimizeEnergy(energy, gram, linear);
 return {
  massRatio: sectionArea/(PI*solvedEnergy),
  volumeRatio: volume/(PI*sectionArea),
  clipped: area < PI*sectionArea*(1 - 1e-6)
 };
}

// Both ratios are relative to the nominal round bore and centre-line arc.
// For a circular half-torus φ = θ/π solves Laplace exactly. Integrating the
// angular velocity (proportional to 1/r) gives the analytic inertance.
export function bendAcousticRatios(p, sign, {order = 16, harmonics = 5, powers = 6} = {}) {
 const q = p.a/p.R;
 if (!(q > 0 && q < 1)) return null;
 if (!p.fdm) return {massRatio:(1 + Math.sqrt(1-q*q))/2, volumeRatio:1, clipped:false};
 const key = [q, p.fdmAngle, sign, order, harmonics, powers].join(':');
 if (!cache.has(key)) {
  const nodes = order === 16 ? standardGrid : gaussLegendre(order);
  const ratios = solveShapedBend(q, p.fdmAngle, sign, nodes, harmonics, transversePowers.slice(0, powers));
  if (cache.size >= 96) cache.delete(cache.keys().next().value);
  cache.set(key, ratios);
 }
 const ratios = cache.get(key);
 return ratios.massRatio > 0 && Number.isFinite(ratios.massRatio) ? ratios : null;
}
