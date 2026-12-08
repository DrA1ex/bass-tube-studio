import test from 'node:test';
import assert from 'node:assert/strict';
import {design} from '../src/design.js';
import {resultParams, rotateHole, zeroTuneHoles} from '../src/ergonomics.js';
import {tuningError} from '../src/holes.js';
import {analyzePhysicalImpedance} from '../src/physical-audio.js';
import {noteSound, playableNotes} from '../src/playback.js';
import {audioDefaults, projectJSON, readProject} from '../src/project.js';

const automatic = {source: 'whistle', termination: 'stopped', layout: 'dense', note: 'A2', holeCount: 4,
 autoFitFolds: true, autoHoleDiameter: true};
const previousHoles = {
 side: [[81.37187182538084, 7.95], [24.5, 4], [39.00380812863688, 7.4125], [102.98843541218537, 8]],
 axial: [[80.92187182541927, 7.925], [24.900000000000006, 4], [39.451403772647325, 7.3875], [103.38843483239685, 8]]
};

function legacyProject(whistleHead) {
 const holeOverrides = previousHoles[whistleHead].map(([z, diameter], i) => ({
  column: i ? 2 : 1, angle: i ? 139.10660535086913 : 210, z, diameter
 }));
 return readProject({version: 1, params: {...automatic, whistleHead, placementResolved: true, resolvedCount: 5,
  foldOffsets: [0, 0], holeOverrides}}).params;
}

const pinsOf = d => d.holes.map(({column, z, angle, diameter}) => ({column, z, angle, diameter}));

function steadyRms(d, tag) {
 const pcm = noteSound(d, tag, {...audioDefaults, sampleRate: 16000, duration: 1});
 const samples = pcm.slice(4000, 12000);
 return Math.sqrt(samples.reduce((sum, s) => sum + s * s, 0) / samples.length);
}

test('default stopped whistles select playable vents within pitch and hand limits', () => {
 for (const whistleHead of ['side', 'axial']) {
  const raw = {...automatic, whistleHead};
  const original = design(legacyProject(whistleHead));
  const next = design(raw);
  assert.equal(next.n, original.n);
  assert.ok(next.handSpan <= next.p.handSpan);
  assert.ok(next.holes.every(h => h.diameter <= 4 && !h.manual));
  assert.ok(next.holes[0].s > original.holes[0].s);
  assert.ok(tuningError(next) < 1);

  const previous = playableNotes(original);
  const tonic = analyzePhysicalImpedance(next, next.modes, {points: 0}).soundingFrequency;
  for (const [index, tag] of playableNotes(next).entries()) {
   if (!index) continue;
   const {fundamental} = analyzePhysicalImpedance(next, tag.modes, {fingering: index, points: 0});
   assert.ok(fundamental?.Q > 0, `${whistleHead} ${tag.note} should have a resolved passive peak`);
   const cents = 1200 * Math.log2(fundamental.frequency / tonic * next.fingerings[0].target / next.fingerings[index].target);
   assert.ok(Math.abs(cents) < 15, `${whistleHead} ${tag.note}: sounding interval differs by ${cents} cents`);
   const delta = 20 * Math.log10(steadyRms(next, tag) / steadyRms(original, previous[index]));
   assert.ok(delta >= 4, `${whistleHead} ${tag.note}: improvement of ${delta} dB`);
  }
 }
});

test('stopped whistle planning retains explicit common diameters', () => {
 const fixed = design({...automatic, holeDiameter: 3.75, autoHoleDiameter: false});
 assert.deepEqual(fixed.holes.map(h => h.diameter), [3.75, 3.75, 3.75, 3.75]);
});

test('legacy stopped whistle pins retain export tuning until their geometry changes', () => {
 const legacy = legacyProject('side');
 const reopened = readProject(JSON.parse(projectJSON(legacy))).params;
 assert.ok(reopened.legacyStoppedWhistleLayout);
 const pinned = design({...reopened, whistlePressure: 400});
 assert.deepEqual(pinsOf(pinned), legacy.holeOverrides);
 assert.deepEqual(pinned.foldOffsets, legacy.foldOffsets);
 assert.ok(tuningError(pinned) < 1);

 const rotated = rotateHole(reopened, pinned, 0, 215);
 assert.equal(rotated.params.legacyStoppedWhistleLayout, reopened.legacyStoppedWhistleLayout);
 const rotatedDesign = design(readProject(JSON.parse(projectJSON(rotated.params))).params);
 assert.equal(rotatedDesign.holes[0].angle, 215);
 assert.ok(tuningError(rotatedDesign) < 1);

 const edited = {...reopened, holeOverrides: reopened.holeOverrides.map((hole, i) => i ? hole : {...hole, z: hole.z + 0.1})};
 const changed = design(edited);
 assert.equal(changed.p.legacyStoppedWhistleLayout, '');
 assert.deepEqual(pinsOf(changed), edited.holeOverrides);
 assert.ok(tuningError(changed) > 5);

 const tuned = zeroTuneHoles(reopened, pinned);
 assert.equal(tuned.params.legacyStoppedWhistleLayout, '');
 assert.ok(tuningError(tuned.design) < 1);
 assert.ok(tuningError(design(readProject(JSON.parse(projectJSON(tuned.params))).params)) < 1);
});

test('new stopped whistle pins round trip using the corrected model', () => {
 const generated = design(automatic);
 const packed = projectJSON(resultParams(automatic, generated));
 const reopened = design(readProject(JSON.parse(packed)).params);
 assert.equal(reopened.p.legacyStoppedWhistleLayout, '');
 assert.deepEqual(pinsOf(reopened), pinsOf(generated));
 assert.ok(tuningError(reopened) < 1);
});
