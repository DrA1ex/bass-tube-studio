// Reconstruct the internal field from the same inlet pressure used by the
// membrane solver. Complex transfer ratios preserve relative phase and losses.
import {fft} from './physical-audio.js';
import {spatialPressure} from './wave-preview.js';
import {instrumentWaveRoute} from './instrument-wave.js';

const tau = 2 * Math.PI;
const harmonics = 12;
const spectrum = cycle => {
 const re = Float64Array.from(cycle), im = new Float64Array(re.length);
 fft(re, im);
 return Array.from({length: harmonics}, (_, i) => [2 * re[i+1] / re.length, 2 * im[i+1] / re.length]);
};

function voiceDesign(d, drone) {
 return drone ? {...d, ...d.drone, holes: [], slider: null, segments: d.segments.slice(2*d.n-1)} : d;
}

export function prepareField(d, trace) {
 const {model, f0, lossScale, travel, drone} = trace;
 const geometry = voiceDesign(d, drone);
 const profile = spatialPressure(model, f0, lossScale, trace.impulsePressure ? 58 : 150);
 const route = instrumentWaveRoute(geometry, profile, travel);
 const endSlider = geometry.slider?.returns?.length ? null : geometry.slider;
 const coordinates = profile.points.map(p => p.x);
 const samples = route.points.map(p => {
  let i = 0;
  while (i < coordinates.length-2 && coordinates[i+1] <= p.acoustic) i++;
  const body = p.s-route.headLength;
  const radius = body < d.p.seatLength ? d.p.sa
   : body < d.p.joint ? d.p.sa+(d.p.a-d.p.sa)*(body-d.p.seatLength)/d.p.transitionResolved
   : endSlider && body > geometry.L-endSlider.tenon+travel ? endSlider.inner : p.radius ?? d.p.a;
  return {x:p.x,y:p.y,z:p.z,s:p.s,radius,roof:p.roof,i,t:Math.max(0, Math.min(1,(p.acoustic-coordinates[i]) / (coordinates[i+1]-coordinates[i] || 1)))};
 });
 const field = {samples, count:coordinates.length, head:route.headLength, length:route.length, whistle:!!model.windowRadius,
  radius:d.p.a, cupRadius:route.cupRadius, f0, drone, muted:trace.volume === 0, travel, fingering:trace.fingering};
 if (trace.impulsePressure) return impulseField(field, trace);
 const soft = spectrum(trace.softPressure), full = spectrum(trace.fullPressure);
 const bound = new Float64Array(field.count), flow = new Float64Array(field.count);
 field.bands = full.map((pair, k) => {
  const points = k ? spatialPressure(model, f0*(k+1), lossScale, 150).points : profile.points;
  const coeff = new Float32Array(points.length*4);
  const amplitude = Math.max(Math.hypot(...pair), Math.hypot(...soft[k]));
  points.forEach((p,i) => {
   coeff.set([p.re,p.im,p.flowRe,p.flowIm],4*i);
   bound[i] += amplitude*Math.hypot(p.re,p.im);
   flow[i] += amplitude*Math.hypot(p.flowRe,p.flowIm);
  });
  return {soft:soft[k],full:pair,coeff};
 });
 return Object.assign(field,{phase:trace.phase,envelope:trace.envelope,dynamics:trace.dynamics,
  softOpening:trace.softOpening,fullOpening:trace.fullOpening, sampleRate:trace.sampleRate,pMax:Math.max(1e-12,...bound),uMax:Math.max(1e-12,...flow)});
}

// Impulse playback has no periodic phase. Propagate its recorded broadband
// inlet pressure frequency by frequency, then transform each station back to
// time. A low-pass decimator and zero padding keep the display tractable.
function impulseField(field, trace) {
 const {impulsePressure:input,impulseRate,model,lossScale}=trace;
 const stride=trace.bipolarProbe?4:8, rate=impulseRate/stride;
 let end=input.length, peak=0;
 for(const x of input) peak=Math.max(peak,Math.abs(x));
 while(end>1 && Math.abs(input[end-1])<peak*1e-5) end--;
 const length=Math.min(Math.ceil(input.length/stride),Math.ceil(end/stride)+Math.ceil(rate*.18));
 let n=1;
 while(n<length+rate*.25) n*=2;
 const re=new Float64Array(n),im=new Float64Array(n);
 const taps=Array.from({length:65},(_,i)=>{
  const x=i-32;
  const cutoff=.8/stride;
  return (x?Math.sin(Math.PI*cutoff*x)/(Math.PI*x):cutoff)*(.5-.5*Math.cos(tau*i/64));
 });
 for(let i=0;i<length;i++) for(let j=0;j<taps.length;j++) re[i]+=(input[i*stride+j-32]||0)*taps[j];
 fft(re,im);
 // Pack pressure and scaled flow into the real and imaginary parts of one IFFT.
 const rows=Array.from({length:field.count},()=>[new Float32Array(n),new Float32Array(n)]);
 for(let k=1;k<n/2;k++){
  const points=spatialPressure(model,k*rate/n,lossScale,58).points;
  for(let i=0;i<points.length;i++){
   const p=points[i], [a,b]=rows[i];
   const pr=re[k]*p.re-im[k]*p.im, pi=im[k]*p.re+re[k]*p.im;
   const ur=re[k]*p.flowRe-im[k]*p.flowIm, ui=im[k]*p.flowRe+re[k]*p.flowIm;
   a[k]=pr-ui; b[k]=pi+ur; a[n-k]=pr+ui; b[n-k]=ur-pi;
  }
 }
 let pMax=1e-12,uMax=1e-12;
 const frames=rows.map(([a,b])=>{
  fft(a,b,true);
  for(let i=0;i<length;i++){pMax=Math.max(pMax,Math.abs(a[i]));uMax=Math.max(uMax,Math.abs(b[i]));}
  return [a.slice(0,length),b.slice(0,length)];
 });
 return Object.assign(field,{frames,rate,pMax,uMax,duration:input.length/impulseRate});
}

// The view supplies one continuous timestamp for phase, pressure and motion.
// Interpolate unwrapped phase so sub-sample steps remain smooth at 1/1000.
function interpolate(values,i,t){
 return values[i]+((values[i+1]??values[i])-values[i])*t;
}
export function sampleField(field,time,out=new Float32Array(field.count*3)){
 out.fill(0);
 if(time<0 || field.muted) return out;
 if(field.frames){
  const pos=time*field.rate, j=Math.floor(pos), t=pos-j;
  const fade=Math.min(1,Math.max(0,(field.duration-time)/.02));
  if(j>=field.frames[0][0].length) return out;
  field.frames.forEach(([a,b],i)=>{
   out[3*i]=fade*(a[j]*(1-t)+(a[j+1]||0)*t)/field.pMax;
   out[3*i+1]=fade*(b[j]*(1-t)+(b[j+1]||0)*t)/field.uMax;
  });
  return out;
 }
 const pos=time*field.sampleRate,index=Math.floor(pos),t=pos-index;
 const env=interpolate(field.envelope,index,t);
 if(!env) return out;
 const mix=interpolate(field.dynamics,index,t), phase=interpolate(field.phase,index,t);
 field.bands.forEach(({soft,full,coeff},k)=>{
  const angle=tau*phase*(k+1), c=Math.cos(angle),s=Math.sin(angle);
  const a=soft[0]+mix*(full[0]-soft[0]), b=soft[1]+mix*(full[1]-soft[1]);
  const r=env*(a*c-b*s), im=env*(a*s+b*c);
  for(let i=0;i<field.count;i++){
   const j=i*4;
   out[3*i]+=(r*coeff[j]-im*coeff[j+1])/field.pMax;
   out[3*i+1]+=(r*coeff[j+2]-im*coeff[j+3])/field.uMax;
   out[3*i+2]+=(im*coeff[j+2]+r*coeff[j+3])/((k+1)*field.uMax);
  }
 });
 return out;
}

// Display the solver's relative valve gap. The rendered deflection is enlarged.
export function valveOpening(field,time){
 if(!field.softOpening || field.muted) return 0;
 const pos=time*field.sampleRate,i=Math.floor(pos),frac=pos-i;
 const env=interpolate(field.envelope,i,frac);
 if(!env) return 0;
 const phase=interpolate(field.phase,i,frac);
 const x=(phase-Math.floor(phase))*field.softOpening.length;
 const a=Math.floor(x),b=(a+1)%field.softOpening.length,t=x-a;
 const sample=table=>table[a]*(1-t)+table[b]*t;
 const mix=interpolate(field.dynamics,i,frac);
 return env*((1-mix)*sample(field.softOpening)+mix*sample(field.fullOpening));
}
