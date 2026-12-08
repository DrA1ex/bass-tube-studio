// Axisymmetric modes of a taut circular film fixed at its outer edge.
// Each pair is a zero a of J0 and J1(a), which normalizes that mode.
// These numbers are independent of the instrument and recording.
const roots = [
 [2.4048255577,.519147497289], [5.52007811029,-.340264806558],
 [8.65372791291,.271452299928], [11.791534439,-.232459831365],
 [14.9309177085,.206546433078], [18.0710639679,-.18772880304],
 [21.2116366299,.173265894229], [24.3524715307,-.161701550689],
 [27.493479132,.152181213771], [30.6346064684,-.144165977686],
 [33.7758202136,.137296943409], [36.9170983537,-.131324626669]
];

// Periodic quadrature of J0(x) and -J0'(x). Evaluated once per mode,
// outside both the harmonic loop and the audio sample loop.
function bessel(x) {
 let j0=0,j1=0;
 for(let i=0;i<64;i++){
  const s=Math.sin(2*Math.PI*i/64);
  j0+=Math.cos(x*s);
  j1+=s*Math.sin(x*s);
 }
 return [j0/64,j1/64];
}

export function circularModes(mem,cal) {
 const ratio=Math.min(1,mem.rLip/mem.rCup);
 // Effective transverse speed and loss estimated for the reference film.
 // The freely moving face spans a different tension region from the lip.
 const speed=22.6*Math.sqrt(cal.filmTension);
 const q=Math.min(90,70*2.2/cal.filmDamping);
 // Modal volume admittance scales with face area / natural frequency².
 // The normalized bore impedance uses the actual inlet cross section.
 const loading=(mem.rCup/13.85)**4*(10.204/mem.rInlet)**2/cal.filmTension;
 return roots.map(([a,norm])=>{
  const [j0,j1]=bessel(a*ratio);
  const hz=speed*a/(2*Math.PI*mem.rCup*.001);
  return {
   hz,q:1/(1/q+.005*(roots[1][0]/a)**2),
   // Ring force projected onto J0, integrated over the radiating face.
   force:2*j0/(a*norm),
   // Signed ratio of displacement integrated inside the lip to the full disk.
   inner:ratio*j1/norm,
   mobility:loading*4/(a*a)*(roots[0][0]/a)**2
  };
 });
}

// Small-signal response to contact, evaluated on the actual playing harmonics.
// The bore pressure is common over the inner disk. Solve that shared load
// once, so the modes exchange pressure through the same complex impedance.
export function loadedDisk(modes,f,[zr,zi]) {
 let ar=0,ai=0,br=0,bi=0,yr=0,yi=0,cr=0,ci=0;
 for(const m of modes){
  const x=f/m.hz,a=1-x*x,b=x/m.q,den=a*a+b*b;
  const force=m.force*x*x/den;
  const r=force*a,i=-force*b;
  ar+=r; ai+=i;
  br+=m.inner*r; bi+=m.inner*i;
  const mobility=1.9*m.mobility*m.inner*(f/1000)/den;
  cr+=mobility*b; ci+=mobility*a;
  yr+=m.inner*mobility*b; yi+=m.inner*mobility*a;
 }
 const dr=1+zr*yr-zi*yi,di=zr*yi+zi*yr,den=dr*dr+di*di;
 const r=(br*dr+bi*di)/den,i=(bi*dr-br*di)/den;
 const pr=zr*r-zi*i,pi=zr*i+zi*r;
 return {face:[ar-cr*pr+ci*pi,ai-cr*pi-ci*pr],inner:[r,i]};
}
