import {roofDistance,roofProfile} from './fdm.js';

// Spatial lookup for volume rendering. Only the centreline pressure is solved.
// Radial falloff and grain describe optical density, never acoustic amplitude.
// Store nearest station (RG), distance to the wall (B) and fixed grain (A).
export function volumeGrid(voices, showHead, maxSide=192) {
 const samples=[], lo=[Infinity,Infinity,Infinity], hi=lo.map(()=>-Infinity);
 let radius=Infinity;
 for(const voice of voices){
  for(const p of voice.samples){
   if(!showHead && p.s<voice.head) continue;
   const reach=p.roof ? roofProfile(p.radius,p.roof.angle).tip : p.radius;
   samples.push({...p,reach,top:showHead?voice.samples[0].z:voice.samples[0].z-voice.head,
    bottom:voice.samples.at(-1).z,first:p.s<=voice.head+1.6,last:p.s>=voice.length-1.6});
   radius=Math.min(radius,p.radius);
   for(const [i,x] of [p.x,p.y,p.z].entries()){
    lo[i]=Math.min(lo[i],x-reach-2);
    hi[i]=Math.max(hi[i],x+reach+2);
   }
  }
 }
 const step=Math.max(.45,radius/7,...hi.map((v,i)=>(v-lo[i])/maxSide));
 const dims=hi.map((v,i)=>Math.ceil((v-lo[i])/step));
 const [nx,ny,nz]=dims, size=nx*ny*nz;
 const data=new Uint8Array(size*4), distance=new Float32Array(size).fill(Infinity);
 let seed=473;
 for(let i=0;i<size;i++){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  data[i*4+3]=seed>>>24;
 }
 samples.forEach((p,index)=>{
  const x=(p.x-lo[0])/step-.5,y=(p.y-lo[1])/step-.5,z=(p.z-lo[2])/step-.5;
  const r=p.radius/step, reach=p.reach/step+1.8;
  for(let k=Math.max(0,Math.ceil(z-reach));k<=Math.min(nz-1,z+reach);k++){
   const dz=(k-z)**2;
   for(let j=Math.max(0,Math.ceil(y-reach));j<=Math.min(ny-1,y+reach);j++){
    const dy=dz+(j-y)**2;
    for(let i=Math.max(0,Math.ceil(x-reach));i<=Math.min(nx-1,x+reach);i++){
     const d2=dy+(i-x)**2;
     if(d2>reach*reach) continue;
     const n=(k*ny+j)*nx+i;
     if(d2>=distance[n]) continue;
     distance[n]=d2;
     const id=index+1;
     data[4*n]=id&255;data[4*n+1]=id>>8;
     let density=1-d2/(r*r);
     if(p.roof){
      const {ux,uy,radial,vertical,angle}=p.roof;
      const across=-(i-x)*uy+(j-y)*ux;
      const up=((i-x)*ux+(j-y)*uy)*radial+(k-z)*vertical;
      const wall=roofDistance(across,up,r,angle);
      density=1-Math.max(0,1+wall/r)**2;
     }
     const zWorld=lo[2]+(k+.5)*step;
     if((p.first && zWorld>p.top)||(p.last && zWorld<p.bottom)) density=0;
     data[4*n+2]=Math.round(255*Math.max(0,density));
    }
   }
  }
 });
 return {lo,dims,step,data,samples,radius};
}
