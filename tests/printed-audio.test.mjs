import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {design} from '../src/design.js';
import {readProject} from '../src/project.js';
import {analyzePhysicalImpedance} from '../src/physical-audio.js';
import {referenceHz,referenceProfile} from '../src/reference-profile.js';
import {score,referenceParams} from '../validation/printed-audio.mjs';

test('printed example retains the fitted load and improves pitch and harmonic balance', () => {
 const project = readProject(JSON.parse(readFileSync(new URL('../examples/PE-acoustic-analogue.json',import.meta.url))));
 const calibration = project.audio.calibration;
 assert.deepEqual(calibration,referenceProfile.calibration);
 const d = design(project.params);
 assert.equal(d.fingerings.length,referenceHz.length);
 let cents = 0, spectral = 0;
 for (const [i, f] of referenceHz.entries()) {
  const hz = analyzePhysicalImpedance(d,d.fingerings[i].modes,{fingering:i,calibration}).soundingFrequency;
  cents += Math.abs(1200*Math.log2(hz/f));
  const err = score(i,calibration).err;
  assert.ok(err < score(i,{}).err);
  spectral += err;
 }
 // Regression on the fitted instrument. Run validation/printed-audio.mjs --fit
 // separately to withhold each fingering during parameter selection.
 assert.ok(cents/referenceHz.length < 55);
 assert.ok(spectral/referenceHz.length < 7);
});

import {buildAcousticSections,boreTransfer,synthesizePhysical} from '../src/physical-audio.js';

test('free-field path produces the analytic exit phase and inverse-distance gain',()=>{
 const d=design(referenceParams);
 const m=buildAcousticSections(d);
 const f=1200;
 const [zr,zi,r,i]=boreTransfer({...m,exitPath:null},f);
 const [a,b,x,y]=boreTransfer(m,f);
 assert.deepEqual([a,b],[zr,zi]);
 const phase=-2*Math.PI*f*m.exitPath.extra/m.c0;
 assert.ok(Math.abs(x-m.exitPath.gain*(r*Math.cos(phase)-i*Math.sin(phase)))<1e-10);
 assert.ok(Math.abs(y-m.exitPath.gain*(r*Math.sin(phase)+i*Math.cos(phase)))<1e-10);
});

test('turning an opening changes radiation at fixed pitch only when that opening radiates',()=>{
 const d=design(referenceParams), rotated=structuredClone(d);
 const h=rotated.holes[0];
 h.ux*=-1;h.uy*=-1;
 for(const fingering of [0,1]){
  const options={fingering,calibration:referenceProfile.calibration,playingFrequencyHz:referenceHz[fingering],duration:.32};
  const response=model=>boreTransfer(buildAcousticSections(model,options),1900);
  const a=response(d),b=response(rotated);
  assert.deepEqual(a.slice(0,2),b.slice(0,2));
  const render=model=>synthesizePhysical(model,d.fingerings[fingering].modes,options);
  if(fingering){
   assert.notDeepEqual(a.slice(2),b.slice(2));
   assert.notDeepEqual(render(d),render(rotated));
  } else {
   assert.deepEqual(a,b);
   assert.deepEqual(render(d),render(rotated));
  }
 }
});
