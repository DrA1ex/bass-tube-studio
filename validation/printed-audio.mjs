// Run with node validation/printed-audio.mjs [--fit]. Only measured summaries
// are needed. The room, laptop microphone and player's breath are inseparable
// from this single take. Leave-one-fingering-out is an internal check only.
import {design,defaults} from '../src/design.js';
import {analyzePhysicalImpedance,buildAcousticSections,inputImpedance,synthesizePhysical,fft} from '../src/physical-audio.js';
import {referenceHz,referenceProfile} from '../src/reference-profile.js';
import {pathToFileURL} from 'node:url';

// Acoustic analogue. The original has 18 mm bores on 19 mm centres. Divide
// enclosed air volumes by bore area to replace flat lower returns and shaped
// upper bends with circular paths. Match hole distances along that path.
export const referenceParams={...defaults,mode:'length',length:1165.64,count:7,
 outer:20,wall:1,module:20.13,seat:20,seatLength:9,headChamberHeight:14,
 headChamberGap:2.7,gap:-1,floor:1,layout:'dense',scale:'custom',
 customSteps:[2,3,5,6,7],holeCount:5,autoFitFolds:false,autoHoleDiameter:false,
 holeOverrides:[[6,134.181764,8.5],[6,84.181764,8.8],[5,52.810106,8.8],
  [5,102.810106,8.8],[4,141.371658,6.4]].map(([column,z,diameter])=>({column,z,diameter}))};
const d=design(referenceParams);
const measured=[
 [ 0.0, 4.1, 11.3, -5.4, -15.9, 4.6, -3.7, -5.5, -6.7, -1.3, -6.6, -8.9 ],
 [ 0.0, -11.5, -2.9, 0.4, -32.1, -5.4, -6.6, -6.9, -9.1, -18.7, -10.7, -18.5 ],
 [ 0.0, -4.5, -5.0, 5.3, -29.1, -13.8, -9.1, -11.9, -17.8, -22.2, -22.6, -16.4 ],
 [ 0.0, -11.2, -5.6, -11.0, -25.6, -9.9, -13.4, -11.3, -28.3, -13.6, -9.2, -10.1 ],
 [ 0.0, -9.7, 0.3, -7.2, -15.9, -11.9, -11.1, -11.8, -18.3, -13.8, -7.8, -20.2 ],
 [ 0.0, -0.9, -2.6, -4.9, -17.5, -19.2, -12.5, -12.9, -15.3, -19.5, -26.2, -14.5 ]
];
const norm=x=>x.map(y=>Math.max(-30,y-Math.max(...x)));
const targets=measured.map(norm);
const upper=[17.57,18,9.77,19.95,19.09,10.65],centroid=[758,757,525,857,792,523];
const N=4096,sr=16000,win=Float64Array.from({length:2560},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/2559));
export function score(i,cal,f=referenceHz[i]){
 const x=synthesizePhysical(d,d.fingerings[i].modes,{fingering:i,playingFrequencyHz:f,calibration:cal,duration:.4,sampleRate:sr,breath:.12,volume:.25});
 const re=new Float64Array(N),im=new Float64Array(N);
 for(let j=0;j<win.length;j++)re[j]=x[j+1600]*win[j];fft(re,im);
 const db=norm(Array.from({length:12},(_,k)=>{
  let amp=1e-12;
  const bin=Math.round(f*(k+1)*N/sr);
  for(let j=bin-2;j<=bin+2;j++)amp=Math.max(amp,Math.hypot(re[j],im[j]));
  return 20*Math.log10(amp)
 }));
 let total=0,hi=0,c=0;
 for(let j=1;j<N/2;j++){const p=re[j]**2+im[j]**2,hz=j*sr/N;total+=p;c+=hz*p;if(hz>=1500&&hz<4000)hi+=p}
 hi*=100/total;c/=total;
 const err=Math.sqrt(db.reduce((s,x,j)=>s+(x-targets[i][j])**2,0)/12);
 const loss=err+Math.abs(10*Math.log10(hi/upper[i]))*.55+Math.abs(Math.log2(c/centroid[i]))*2;
 return {err,hi,c,loss,db};
}

const mean=xs=>xs.reduce((a,b)=>a+b,0)/xs.length;
const cents=(f,target)=>1200*Math.log2(f/target);
const indices=referenceHz.map((_,i)=>i);
const predict=(i,calibration)=>analyzePhysicalImpedance(d,d.fingerings[i].modes,
 {fingering:i,calibration,points:32}).soundingFrequency;
function fitVolume(train){
 // Cache the bare admittance. Adding a parallel compliance changes only
 // its imaginary part. Scan the first resonance on this fixture at 0.05 Hz.
 const curves=train.map(i=>{
  const m=buildAcousticSections(d,{fingering:i});
  return Array.from({length:2001},(_,j)=>{
   const f=35+j*.05,[a,b]=inputImpedance(m,f),den=a*a+b*b;
   return [a/den,-b/den,2*Math.PI*f*1e-6/(1.204*m.c0**2)];
  });
 });
 let best=Infinity,volume=0;
 for(let v=0;v<=950;v++){
  let error=0;
  curves.forEach((curve,k)=>{
   let min=Infinity,peak=0;
   for(let j=0;j<curve.length;j++){
    const [r,x,w]=curve[j],y=r*r+(x+w*v/10)**2;
    if(y<min){min=y;peak=35+j*.05;}
   }
   error+=cents(peak,referenceHz[train[k]])**2;
  });
  if(error<best){best=error;volume=v/10;}
 }
 return volume;
}
function fit(train){
 const complianceMl=fitVolume(train);
 let best=Infinity,result;
 for(const sealBias of [.10,.13,.15,.17,.19,.21,.24])
 for(const filmTension of [.8,1,1.2])
 for(const filmDamping of [1.4,1.8,2.2])
 for(const emissionBalance of [.35,.55,.65,1,1.5])
 for(const contactResponse of [1.5,2,2.5,3]){
  const cal={sealBias,complianceMl,filmTension,filmDamping,emissionBalance,contactResponse,modalRadiation:1};
  const loss=mean(train.map(i=>score(i,cal).loss));
  if(loss<best){best=loss;result=cal;}
 }
 return result;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 // Only the profile is refitted. The shared radiation and valve model was
 // developed using this recording, so this is not an independent print test.
 const cv=process.argv.includes('--fit');
 if(cv)console.log('Full fit',fit(indices));
 const rows=indices.map(i=>{
  const train=indices.filter(j=>j!==i);
  const cal=cv?fit(train):referenceProfile.calibration;
  const base=predict(i,{}),hz=predict(i,cal);
  const shift=mean(train.map(j=>cents(referenceHz[j],predict(j,{}))));
  const old=score(i,{}),next=score(i,cal),previous=score(i,{...referenceProfile.calibration,modalRadiation:0});
  return {open:i,measured:referenceHz[i],base,hz,ml:cal.complianceMl,
   rawCents:Math.abs(cents(base,referenceHz[i])),shiftCents:Math.abs(cents(base,referenceHz[i])+shift),
   cents:Math.abs(cents(hz,referenceHz[i])),oldDb:old.err,singleRimDb:previous.err,newDb:next.err,
   measuredHigh:upper[i],oldHigh:old.hi,newHigh:next.hi};
 });
 console.log(cv?'Profile fit, one fingering withheld':'Built-in profile, same recording');
 console.table(rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,+v.toFixed(2)]))));
 console.log('Means',Object.fromEntries(Object.keys(rows[0]).slice(5).map(k=>[k,mean(rows.map(r=>r[k]))])));
}
