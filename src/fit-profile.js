import {t} from './i18n.js';
import {analyzePhysicalImpedance, synthesizePhysical} from './physical-audio.js';
import {readPhysicalCalibration} from './physical-calibration.js';
import {referenceProfile} from './reference-profile.js';
import {harmonicLevels} from './recording-pitch.js';

const mean = xs => xs.reduce((sum,x) => sum+x,0)/xs.length;
// Penalize a poor fingering even when its error is diluted by many good ones.
const balanced = (errors,weight=.3) => (1-weight)*mean(errors)+weight*Math.max(...errors);
const best = (items, cost) => items.reduce((a,b) => cost(b)<cost(a) ? b : a);

// Every candidate is shared across fingerings. Withholding a note does not
// change the search grid. Only the training errors select the inlet load.
export function fitProfile(d, audio, measuredHz, spectra, {keepPitch=false}={}) {
 if (!Array.isArray(measuredHz) || measuredHz.length !== d.fingerings.length)
  throw Error(t("Check that the measurements match the fingerings."));
 const ids = measuredHz.map((_,i)=>i).filter(i=>Number.isFinite(measuredHz[i]) && measuredHz[i]>0);
 if (ids.length<2) throw Error(t("At least two measured notes are required."));
 const initial = readPhysicalCalibration(audio.calibration);
 const volumes = new Set([initial.complianceMl]);
 if (!keepPitch) for (let v=0;v<=150;v++) volumes.add(v);
 const loads = new Map();
 function trial(complianceMl) {
  if(loads.has(complianceMl)) return loads.get(complianceMl);
  const calibration = {...initial,complianceMl};
  const errors = ids.map(i=>{
   const {soundingFrequency} = analyzePhysicalImpedance(d,[d.fingerings[i].modes[0]],{fingering:i,calibration,points:2});
   return Math.abs(1200*Math.log2(soundingFrequency/measuredHz[i]));
  });
  const row={calibration,errors};
  loads.set(complianceMl,row);
  return row;
 }
 const trials = [...volumes].map(trial);
 function without(k) {
  const cost = row => balanced(row.errors.filter((_,j)=>j!==k),.2);
  const coarse = best(trials,cost);
  if(keepPitch) return coarse;
  // Refine each fold independently. Sharing the winning neighbourhood
  // across folds would leak the excluded pitch into model selection.
  const centre=Math.round(coarse.calibration.complianceMl*10);
  const nearby=[coarse];
  for(let j=Math.max(0,centre-10);j<=Math.min(1500,centre+10);j++) nearby.push(trial(j/10));
  return best(nearby,cost);
 }
 const winner = without(-1);
 const heldOutCents = !keepPitch && ids.length>=3 ? mean(ids.map((_,k)=>without(k).errors[k])) : null;
 const result = {calibration:winner.calibration,beforeCents:mean(trials[0].errors),
  afterCents:mean(winner.errors),worstBeforeCents:Math.max(...trials[0].errors),
  worstAfterCents:Math.max(...winner.errors),heldOutCents,usedTimbre:false,beforeDb:null,afterDb:null};
 const usable = ids.filter(i=>Array.isArray(spectra?.[i]) && spectra[i].filter(Number.isFinite).length>=6);
 if (usable.length<2) return result;

 // Evaluate both the isolated timbre and what the user will actually hear.
 // Compare harmonic numbers around each rendering's own fundamental. Pitch
 // error is reported separately. Only the inlet load affects the peak search
 // among parameters varied here, so share that search across timbre trials.
 const pitches = new Map();
 function predicted(calibration,i) {
  const key = i+'|'+calibration.complianceMl;
  if (!pitches.has(key)) pitches.set(key,analyzePhysicalImpedance(d,d.fingerings[i].modes,
   {fingering:i,calibration,points:64}).soundingFrequency);
  return pitches.get(key);
 }
 const cache = new Map();
 function noteLoss(calibration,i,native=false) {
  const f = native ? predicted(calibration,i) : measuredHz[i];
  const key = i+'|'+f+JSON.stringify(calibration);
  if (cache.has(key)) return cache.get(key);

  const rate = 16000;
  const pcm = synthesizePhysical(d,[d.fingerings[i].modes[0]],{
   fingering:i,calibration,playingFrequencyHz:f,sampleRate:rate,duration:.54,
   brightness:audio.brightness,breath:audio.breath,volume:.25
  });
  const rendered = harmonicLevels(pcm,rate,f,.14,.44);
  let sum=0, weight=0;
  for (let j=0;j<rendered.length && (j+1)*f<5900;j++) {
   const a = spectra[i][j], b = rendered[j];
   if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
   // Give the first twelve partials as much total weight as the upper 36.
   const w = j<12 ? 3 : 1;
   sum += w*(Math.max(-32,a)-Math.max(-32,b))**2;
   weight += w;
  }
  const value = weight ? Math.sqrt(sum/weight) : 0;
  cache.set(key,value);
  return value;
 }
 const errors = (cal,train,native) => train.map(i=>noteLoss(cal,i,native));
 function select(base,train) {
  const summary = cal => [false,true].map(native=>errors(cal,train,native));
  const baseline = summary(base);
  // Do not trade a worse average or worst note in either condition for a
  // better headline score. Apply the guard on training notes only.
  const cost = cal => {
   const rows=summary(cal);
   if(rows.some((e,k)=>mean(e)>mean(baseline[k])+1e-8 ||
      Math.max(...e)>Math.max(...baseline[k])+1e-8)) return Infinity;
   return mean(rows.map(e=>balanced(e)));
  };
  const seed = {...base};
  for (const k of ['sealBias','filmDamping','filmTension','emissionBalance','contactResponse','modalRadiation'])
   seed[k]=referenceProfile.calibration[k];
  let candidate = best([base,seed],cost);
  // Small bounded search avoids fitting individual harmonics or microphone EQ.
  for (const [key,values] of Object.entries({
   modalRadiation:[0,.5,1], sealBias:[0,.12,.18,.2,.21,.22,.24,.28],
   contactResponse:[0,.8,1.6,2.2,2.6,3], filmDamping:[1,1.6,2.2],
   emissionBalance:[.4,.55,.65,.8,1,1.5], filmTension:[.9,.95,.99,1,1.01,1.05,1.1]
  })) candidate = best([candidate,...values.map(v=>({...candidate,[key]:v}))],cost);
  return candidate;
 }
 const candidate = select(winner.calibration,usable);
 const excluded = usable.length>=3 ? usable.map(i=>{
  const train = usable.filter(j=>j!==i);
  const fitted = select(without(ids.indexOf(i)).calibration,train);
  return [noteLoss(fitted,i),noteLoss(fitted,i,true)];
 }) : [];
 const before=errors(initial,usable,false), after=errors(candidate,usable,false);
 const original=errors(initial,usable,true), prediction=errors(candidate,usable,true);
 return {...result,calibration:candidate,usedTimbre:true,
  beforeDb:mean(before),afterDb:mean(after),
  predictedBeforeDb:mean(original),predictedAfterDb:mean(prediction),
  worstBeforeDb:Math.max(...original),worstAfterDb:Math.max(...prediction),
  heldOutDb:excluded.length ? mean(excluded.map(row=>row[0])) : null,
  heldOutPredictionDb:excluded.length ? mean(excluded.map(row=>row[1])) : null,
  notes:usable.map((i,j)=>({open:i,before:original[j],after:prediction[j],
   cents:1200*Math.log2(predicted(candidate,i)/measuredHz[i])}))};
}
