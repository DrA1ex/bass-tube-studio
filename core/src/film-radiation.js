import {circularModes,loadedDisk} from './film-modes.js';
// Reduced radiation model fitted to one thin PE print. These are effective
// modes (including unknown microphone/room coloration), not measured material
// constants. The same transfer acts on every fingering. Signed participation
// allows opposite motion of adjacent parts of the film. No note lookup.
const add = (...terms) => terms.reduce(([a,b],[c,d]) => [a+c,b+d],[0,0]);
const mul = ([a,b],[c,d]) => [a*c-b*d,a*d+b*c];
const scale = ([a,b],k) => [a*k,b*k];
function lowPass2(x) {
 const den = (1+x*x)**2;
 return [(1-x*x)/den,-2*x/den];
}

// Complex velocity response of a damped mode to periodic forcing.
function mode(f, centre, q, weight) {
 const x = f/centre, a = 1-x*x, b = x/q;
 return scale([b,a],weight*b/(a*a+b*b));
}

export function filmRadiator(mem, cal, brightness) {
 const boreScale = 1.4;
 const tension = Math.sqrt(cal.filmTension);
 const face = tension * 13.85/mem.rCup;
 const edge = tension * 2.7/mem.chamberGap;
 const damping = Math.min(1.65,2.2/cal.filmDamping);
 const cutoff = (3400+1800*brightness)*Math.sqrt(damping);
 const modes=circularModes(mem,cal);
 // Precompute the complex response to a unit contact once per harmonic.
 // The iterative valve and final radiation must use the same rear flow.
 function contactTransfer(f,load) {
  const disk=loadedDisk(modes,f,load);
  // Opposite face motion and integration from acceleration to flow.
  const rear=mul(disk.inner,[0,2.6*1.4*1000/f]);
  return {
   face:disk.face,
   recoil:scale(mul(rear,lowPass2(f/cutoff)),cal.contactResponse/2.5*.235/.278)
  };
 }
 function radiate(f, bore, velocity, impact, flow, pressure, load, disk) {
  const body = add([.63,0],mode(f,183*face,15*damping,1.35),
   mode(f,294*face,18*damping,-4.5),mode(f,390*face,3*damping,-2.8),
   mode(f,940*face,2*damping,.55));
  const edgeQ=2.6*damping;
  const rim = add(mode(f,1050*edge,1.4*edgeQ,7.5),
   mode(f,1440*edge,11*edgeQ,9),mode(f,2170*edge,11*edgeQ,-19),
   mode(f,2890*edge,10*edgeQ,12),mode(f,3400*edge,8*edgeQ,18));
  // The pressure difference across the film drives a compliant displacement.
  // Bound the linear load near very narrow impedance peaks.
  const loaded = scale(load,1/Math.max(1,Math.hypot(...load)/55));
  const dp = add(mul(loaded,flow),scale(pressure,-1));
  const flex = mul(mul(dp,[0,.019*f/80]),lowPass2(f/(175*face)));
  const strike=scale(impact,cal.contactResponse/2.5);
  const direct = add(scale(mul(velocity,body),.28),flex,
   scale(mul(flow,mode(f,270*face,1,1)),-.25),
   scale(mul(strike,rim),1.35),scale(mul(strike,disk.face),2.6));
  // Each aperture already carries its own propagation phase in boreTransfer.
  return {
   bore: scale(bore,boreScale),
   // The microphone balance must not change pressure inside the bore.
   recoil: mul(impact,disk.recoil),
   film: scale(mul(direct,lowPass2(f/cutoff)),1/.278)
  };
 }
 return {contactTransfer,radiate,boreScale};
}
