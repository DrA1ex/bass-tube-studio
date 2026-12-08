import test from 'node:test';
import assert from 'node:assert/strict';
import {design} from '../src/design.js';
import {referenceParams,score} from '../validation/printed-audio.mjs';
import {referenceHz,referenceProfile} from '../src/reference-profile.js';
import {fitProfile} from '../src/fit-profile.js';
import {synthesizePhysical} from '../src/physical-audio.js';
import {harmonicLevels} from '../src/recording-pitch.js';

const d = design(referenceParams);
test('pitch fit estimates one inlet load, supports gaps and reports excluded notes',()=>{
 const result = fitProfile(d,{},referenceHz.map((f,i)=>i===2?null:f));
 assert.ok(result.afterCents<result.beforeCents && result.heldOutCents>0);
 assert.equal(result.usedTimbre,false);
 assert.ok(result.calibration.complianceMl>30);
});
test('spectrum fitting preserves locked pitch and validates on omitted fingerings',()=>{
 const target=referenceProfile.calibration;
 const measured=referenceHz.map((f,i)=>i<3?f:null);
 const spectra=measured.map((f,i)=>f && harmonicLevels(synthesizePhysical(d,d.fingerings[i].modes,{
  calibration:target,playingFrequencyHz:f,fingering:i,duration:.54,sampleRate:16000
 }),16000,f,.14,.44));
 const initial={...target,modalRadiation:0};
 const result=fitProfile(d,{calibration:initial},measured,spectra,{keepPitch:true});
 assert.equal(result.calibration.complianceMl,initial.complianceMl);
 assert.equal(result.beforeCents,result.afterCents);
 assert.ok(result.afterDb<result.beforeDb && Number.isFinite(result.heldOutDb));
 assert.equal(initial.modalRadiation,0);
 assert.ok(result.predictedAfterDb<=result.predictedBeforeDb);
 assert.ok(result.worstAfterDb<=result.worstBeforeDb);
 assert.ok(Number.isFinite(result.heldOutPredictionDb));
 assert.deepEqual(result.notes.map(row=>row.open),[0,1,2]);
});
test('PE modal response improves mean low partial error vs previous PE rendering at identical pitch',()=>{
 const cal=referenceProfile.calibration;
 const error=c=>referenceHz.reduce((sum,_,i)=>sum+score(i,c).err,0)/referenceHz.length;
 assert.ok(error(cal)<error({...cal,modalRadiation:0})-.5);
});

import {listeningPair} from '../src/listening-pair.js';
test('recording comparison matches sustain levels without modifying either source',()=>{
 const a=new Float32Array(1000).fill(.01), b=new Float32Array(1000).fill(.5);
 const {data,cues}=listeningPair(a,b,1000,.4);
 assert.equal(cues[1].start,1.22);
 assert.ok(Math.abs(data[500]-data[1720])<1e-6);
 assert.equal(data[1100],0);
 assert.equal(b[500],.5);
 assert.throws(()=>listeningPair(a,new Float32Array(1000),1000,.4),/too quiet/);
});

test('balanced pitch fit reports worst error and preserves locked pitch',()=>{
 const calibration=referenceProfile.calibration;
 const run=keepPitch=>fitProfile(d,{calibration},referenceHz,null,{keepPitch});
 const locked=run(true),fit=run(false);
 assert.equal(locked.worstBeforeCents,locked.worstAfterCents);
 assert.ok(fit.worstAfterCents<locked.worstBeforeCents);
 assert.ok(fit.heldOutCents<60);
 assert.ok(fit.afterCents<=fit.worstAfterCents);
});
