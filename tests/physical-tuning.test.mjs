import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults, design} from '../src/design.js';
import {holeIntervals, holeSeparated} from '../src/holes.js';
import {refinePhysicalHoles} from '../src/physical-tuning.js';
import {analyzePhysicalImpedance} from '../src/physical-audio.js';

const source = () => design({...defaults, holeCount: 3, scale: 'custom', customSteps: [2, 5, 7]});

test('physical refinement reduces relative tuning error without changing the body or hole directions', () => {
 const d = source();
 const result = refinePhysicalHoles(d, {});
 assert.equal(result.improved, true);
 assert.equal(result.rows.length, d.holes.length + 1);
 assert.equal(result.rows[0].open, 0);
 assert.ok(result.afterError < result.beforeError);
 assert.ok(result.afterMax <= result.beforeMax + 0.1);
 assert.ok(result.rows.every(row => !Object.hasOwn(row, 'toleranceCents')));
 const rebuilt = design(result.params);
 assert.equal(rebuilt.n, d.n);
 assert.ok(Math.abs(rebuilt.L - d.L) < 1e-4);
 assert.deepEqual(rebuilt.cols, d.cols);
 assert.deepEqual(rebuilt.holes.map(h => h.column), d.holes.map(h => h.column));
 assert.deepEqual(rebuilt.holes.map(h => h.angle), d.holes.map(h => h.angle));
 for (let i = 0; i < rebuilt.holes.length; i++) {
  const hole = rebuilt.holes[i];
  assert.ok(holeIntervals(rebuilt, hole.diameter, {
   column: hole.column, z: hole.z, angle: hole.angle
  }).length > 0);
  assert.equal(holeSeparated(rebuilt, rebuilt.holes.filter((_, j) => i !== j), hole), true);
 }
});

test('optional movement limit constrains every hole Z without degrading the accepted result', () => {
 const d = source();
 const unrestricted = refinePhysicalHoles(d, {});
 const limited = refinePhysicalHoles(d, {}, {maxMoveMm: 1});
 assert.ok(unrestricted.design.holes.some((hole, i) => Math.abs(hole.z - d.holes[i].z) > 1));
 assert.ok(limited.design.holes.every((hole, i) => Math.abs(hole.z - d.holes[i].z) <= 1 + 1e-8));
 assert.ok(limited.afterError <= limited.beforeError);
 assert.ok(limited.afterMax <= limited.beforeMax + 0.1);
 assert.throws(() => refinePhysicalHoles(d, {}, {maxMoveMm: 0}), /movement limit/);
 assert.throws(() => refinePhysicalHoles(d, {}, {maxMoveMm: -2}), /movement limit/);
});

test('diameter change limit is enforced against each original hole after rounding and roundtrip', () => {
 const d = source();
 const unrestricted = refinePhysicalHoles(d, {});
 const limit = 0.015;
 const bounded = refinePhysicalHoles(d, {}, {maxMoveMm: 10, maxDiameterChangeMm: limit});
 assert.ok(unrestricted.design.holes.some((hole, i) => Math.abs(hole.diameter - d.holes[i].diameter) > limit));
 assert.ok(bounded.design.holes.every((hole, i) =>
  Math.abs(hole.diameter - d.holes[i].diameter) <= limit + 1e-8
  && Math.abs(hole.z - d.holes[i].z) <= 10 + 1e-8));
 assert.ok(bounded.afterError <= bounded.beforeError);
 assert.ok(bounded.afterMax <= bounded.beforeMax + 0.1);
 assert.throws(() => refinePhysicalHoles(d, {}, {maxDiameterChangeMm: 0}), /limit on diameter changes/);
 assert.throws(() => refinePhysicalHoles(d, {}, {maxDiameterChangeMm: -0.5}), /limit on diameter changes/);
});

test('diameter tolerance reports isolated acoustic sensitivity in cents', () => {
 const d = source();
 const tolerance = 0.2;
 const result = refinePhysicalHoles(d, {}, {diameterToleranceMm: tolerance});
 assert.ok(result.rows.every(row => row.toleranceCents === null || row.toleranceCents >= 0));
 assert.ok(result.rows.some(row => row.toleranceCents > 0));
 const final = result.design;
 let changed = null;
 for (let index = 0; index < final.holes.length && !changed; index++) for (const sign of [-1, 1]) {
  const current = final.holes[index], trialDiameter = current.diameter + sign * tolerance;
  const spaces = holeIntervals(final, trialDiameter, {column: current.column, z: current.z, angle: current.angle});
  if (!spaces.length) continue;
  const perturbed = {...current, ...spaces[0].at(current.s), z: current.z, s: current.s, diameter: trialDiameter};
  if (!holeSeparated(final, final.holes.filter((_, i) => i !== index), perturbed)) continue;
  const holes = final.holes.slice(); holes[index] = perturbed;
  changed = {...final, holes};
 }
 assert.ok(changed, 'at least one isolated diameter perturbation must be feasible');
 const simulated = (model, open) => analyzePhysicalImpedance(model, [model.fingerings[open].modes[0]], {
  fingering: open, points: 2
 }).soundingFrequency;
 const baseline = d.fingerings.map((_, i) => simulated(d, i));
 for (let open = 0; open < result.rows.length; open++) {
  const predicted = result.rows[open].before * simulated(changed, open) / baseline[open];
  const delta = Math.abs(1200 * Math.log2(predicted / result.rows[open].target) - result.rows[open].afterCents);
  assert.ok(result.rows[open].toleranceCents >= delta - 1e-4);
 }
 const impossible = refinePhysicalHoles(d, {}, {diameterToleranceMm: 100});
 assert.ok(impossible.rows.every(row => row.toleranceCents === null));
 assert.ok(impossible.limitations.some(message => /6 of 6 ± tolerance cases/.test(message)));
 assert.throws(() => refinePhysicalHoles(d, {}, {diameterToleranceMm: -0.1}), /diameter tolerance/);
});

test('measured pitches use simulated before/after ratios, and partial measurements are supported', () => {
 const d = source();
 const initial = refinePhysicalHoles(d, {});
 const anchor = 61.2;
 const measured = initial.rows.map((row, i) => i === 2 ? null : anchor * d.fingerings[i].target / d.fingerings[0].target * (i ? 2 ** ((i % 2 ? -30 : 35) / 1200) : 1));
 const result = refinePhysicalHoles(d, {}, {measuredHz: measured});
 assert.equal(result.rows[0].target, anchor);
 assert.equal(result.rows[0].before, anchor);
 assert.equal(result.rows[1].before, measured[1]);
 assert.ok(result.limitations.some(message => message.includes('Missing measurements')));
 assert.ok(result.afterError <= result.beforeError);
 assert.ok(result.afterMax <= result.beforeMax + 0.1);
 const simulated = (model, open) => analyzePhysicalImpedance(model, [model.fingerings[open].modes[0]], {
  fingering: open, points: 2
 }).soundingFrequency;
 for (let i = 0; i < measured.length; i++) if (measured[i] != null) {
  const expected = measured[i] * simulated(result.design, i) / simulated(d, i);
  assert.ok(Math.abs(result.rows[i].after - expected) < 1e-6);
 }
 assert.throws(() => refinePhysicalHoles(d, {}, {measuredHz: [60]}), /Measurements/);
 assert.throws(() => refinePhysicalHoles(d, {}, {measuredHz: [60, -1, null, null]}), /frequencies/);
});

test('already perfect measured relative intervals and body without holes remain unchanged', () => {
 const d = source();
 const baseline = refinePhysicalHoles(d, {});
 const closed = baseline.rows[0].before;
 const ideal = d.fingerings.map(f => closed * f.target / d.fingerings[0].target);
 const unchanged = refinePhysicalHoles(d, {}, {measuredHz: ideal});
 assert.equal(unchanged.improved, false);
 assert.ok(unchanged.rows.every(row => Math.abs(row.afterCents) < 1e-9));
 const absolute = refinePhysicalHoles(d, {}, {relative: false});
 assert.deepEqual(absolute.rows.map(row => row.target), d.fingerings.map(f => f.target));
 assert.ok(absolute.afterError <= absolute.beforeError);
 const bare = design(defaults);
 const empty = refinePhysicalHoles(bare, {});
 assert.equal(empty.improved, false);
 assert.deepEqual(empty.rows.map(row => row.open), [0]);
});
