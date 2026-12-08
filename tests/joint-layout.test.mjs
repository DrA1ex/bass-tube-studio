import {test} from 'node:test';
import assert from 'node:assert/strict';
import {design, defaults, noteFrequency} from '../src/design.js';
import {ergonomicOptions} from '../src/adjust.js';
import {handErgonomics, holeIntervals, holeSeparated, tuningError, tuningTolerance} from '../src/holes.js';
import {audioDefaults, projectJSON, readProject} from '../src/project.js';

const near = (a, b, tolerance = 1e-7) => assert.ok(Math.abs(a - b) <= tolerance, `${a} vs ${b}`);
const length = (segments, radius) => segments.reduce((sum, s) =>
 sum + (s.kind === 'turn' ? Math.PI * radius : Math.abs(s.z1 - s.z0)), 0);

test('joint hand fit changes columns, diameters, and folds while saving the complete tuning', () => {
 const raw = {...defaults, note: 'C1', count: 19, holeCount: 4, gap: -2, handSpan: 48, autoFitFolds: true, autoHoleDiameter: true};
 const initial = design(raw);
 const {best} = ergonomicOptions(raw);
 assert.ok(best.params.placementResolved);
 const saved = readProject(JSON.parse(projectJSON(best.params, audioDefaults))).params;
 const next = design(saved);
 near(next.handSpan, best.span);
 assert.ok(next.handSpan < initial.handSpan - 30);
 assert.ok(handErgonomics(next).penalty < handErgonomics(initial).penalty * 0.1);
 assert.notDeepEqual(next.holes.map(h => h.column), initial.holes.map(h => h.column));
 assert.notDeepEqual(next.holes.map(h => h.diameter), initial.holes.map(h => h.diameter));
 assert.notDeepEqual(next.foldOffsets, initial.foldOffsets);
 assert.deepEqual(next.fingerings.map(f => f.target), initial.fingerings.map(f => f.target));
 assert.ok(tuningError(next) <= tuningTolerance);
 near(length(next.segments, next.p.R), initial.L);
 for (let i = 0; i < next.holes.length; i++) {
  const h = next.holes[i];
  assert.ok(holeIntervals(next, h.diameter, {column: h.column, z: h.z, angle: h.angle}).length);
  assert.ok(holeSeparated(next, next.holes.slice(0, i), h));
 }
});

test('hand instructions use actual mouth distances and permit 55 mm between two hands', () => {
 const d = design({note: 'G1', count: 15, holeCount: 7, autoFitFolds: true, autoHoleDiameter: true});
 const {steps, span} = handErgonomics(d);
 assert.deepEqual(steps.map(step => step.limit), [30, 30, 55, 30, 30, 30]);
 assert.ok(steps.every(step => step.min === 18 && step.distance <= span));
});

test('joint hand fit respects explicitly pinned column, height, angle, and diameter', () => {
 const raw = {...defaults, note: 'C1', count: 19, holeCount: 4, gap: -2, handSpan: 65, autoFitFolds: true, autoHoleDiameter: true};
 const {column, z, angle, diameter} = design(raw).holes[0];
 const {best} = ergonomicOptions({...raw, holeOverrides: [{column, z, angle, diameter}]});
 const d = design(best.params), h = d.holes[0];
 assert.equal(h.column, column);
 near(h.z, z);
 near(h.angle, angle);
 near(h.diameter, diameter);
 assert.ok(tuningError(d) <= tuningTolerance);
});

test('unreachable hand fit keeps the input intact, whether or not a tuned layout exists', () => {
 const raw = {...defaults, note: 'C2', count: 7, holeCount: 4, handSpan: 25, autoFitFolds: true};
 const snapshot = structuredClone(raw);
 const feasible = ergonomicOptions(raw, {maxAttempts: 0}).best;
 assert.ok(feasible.unchanged && feasible.span > raw.handSpan);
 assert.deepEqual(feasible.params, snapshot);
 assert.deepEqual(raw, snapshot);

 const pinned = {...raw, holeOverrides: design(raw).holes.map(({column, z, angle, diameter}) => ({column, z, angle, diameter}))};
 const pinnedSnapshot = structuredClone(pinned);
 const fixed = ergonomicOptions(pinned).best;
 assert.ok(fixed?.unchanged);
 assert.deepEqual(fixed.params, pinnedSnapshot);

 const invalid = {...raw, holeOverrides: [{column: 1, z: 0, angle: 0, diameter: 8}]};
 const invalidSnapshot = structuredClone(invalid);
 assert.equal(ergonomicOptions(invalid).best, null);
 assert.deepEqual(invalid, invalidSnapshot);
});

test('interleaved pair keeps coplanar inlets 48 mm apart, a reverse drone, and both acoustic lengths', () => {
 const raw = {...defaults, note: 'G1', droneNote: 'D2', droneLayout: 'interleaved', holeCount: 7, autoFitFolds: true, autoHoleDiameter: true};
 const params = readProject(JSON.parse(projectJSON(raw, audioDefaults))).params;
 const d = design(params), first = d.segments[0], k = 2 * d.n - 1, second = d.segments[k];
 near(Math.hypot(first.x - second.x, first.y - second.y), 48);
 near(first.z0, second.z0);
 assert.equal(second.first, true);
 assert.equal(d.segments[k - 1].z1, 0);
 assert.equal(d.segments.at(-1).z1, 0);
 near(length(d.segments.slice(0, k), d.p.R), d.L);
 near(length(d.segments.slice(k), d.p.R), d.drone.L);
 near(d.drone.frequency, noteFrequency('D2'));
 assert.ok(d.drone.clearance >= 0.5 - 1e-8);
 assert.ok(d.w <= d.p.width && d.d <= d.p.depth && d.inlet + d.p.headReserve <= d.p.height);
 assert.ok(tuningError(d) <= tuningTolerance);
 const droneCols = d.cols.slice(d.n), centroid = [0, 1].map(i => droneCols.reduce((sum, c) => sum + c[i], 0) / droneCols.length);
 const distance = c => Math.hypot(c[0] - centroid[0], c[1] - centroid[1]);
 assert.ok(distance(droneCols[0]) > distance(droneCols.at(-1)));
 for (const h of d.holes) {
  assert.ok(holeIntervals(d, h.diameter, {column: h.column, z: h.z, angle: h.angle}).length);
 }
});

test('interleaved fitting handles a straight at its exact hole margin and either rectangular bed orientation', () => {
 const raw = {...defaults, note: 'C2', droneNote: 'C2', droneLayout: 'interleaved', holeCount: 8, autoFitFolds: true, autoHoleDiameter: true};
 const eight = design(raw);
 assert.equal(eight.holes.length, 8);
 assert.equal(eight.drone.spacing, 48);
 assert.ok(tuningError(eight) <= tuningTolerance);

 for (const [width, depth] of [[59, 100], [100, 59]]) {
  const d = design({...raw, droneNote: 'G2', holeCount: 3, width, depth});
  assert.ok(d.w <= width && d.d <= depth);
  assert.equal(d.drone.spacing, 48);
 }
});

test('old projects keep the adjacent pair layout and invalid modes are rejected', () => {
 const saved = readProject({version: 1, params: {note: 'C2', droneNote: 'G2'}});
 assert.equal(saved.params.droneLayout, 'side');
 assert.equal(design(saved.params).drone.note, 'G2');
 assert.throws(() => readProject({version: 1, params: {droneLayout: 'unknown'}}), /drone layout/);
 assert.throws(() => design({note: 'C2', droneNote: 'G2', droneLayout: 'interleaved', width: 40, depth: 40}), /print volume/);
});
